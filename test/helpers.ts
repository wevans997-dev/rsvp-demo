import { SELF } from "cloudflare:test";

let counter = 0;
/** A phone number no other test uses, so tests cannot collide on rate limits or accounts. */
export const uniquePhone = () => `+1202555${String(1000 + ++counter).padStart(4, "0")}`;

/** A browser stand-in: keeps cookies between requests and has its own IP address. */
export class Client {
  private cookies = new Map<string, string>();
  private ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

  async request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const res = await SELF.fetch(`https://example.com${path}`, {
      method,
      headers: {
        "CF-Connecting-IP": this.ip,
        // Browsers send Origin on every non-GET request; the API rejects cross-site ones.
        ...(method === "GET" ? {} : { Origin: "https://example.com" }),
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const [name = "", value = ""] = pair.split("=");
      if (/max-age=0/i.test(line) || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Not JSON, for example the CSV export. Callers read `text` instead.
    }
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON bodies
    return { status: res.status, body: parsed as any, text, headers: res.headers };
  }

  get = (path: string) => this.request("GET", path);
  post = (path: string, body?: unknown) => this.request("POST", path, body);
  put = (path: string, body?: unknown) => this.request("PUT", path, body);
  hasCookie = (name: string) => this.cookies.has(name);
  cookie = (name: string) => this.cookies.get(name);

  async passGate() {
    return this.post("/api/gate", { password: "letmein" });
  }

  /** Gate, then phone verification with the fixed test code. */
  async signIn(phone = uniquePhone()) {
    await this.passGate();
    await this.post("/api/auth/start", { phone, botToken: "bot-check-off" });
    const res = await this.post("/api/auth/verify", { phone, code: "000000" });
    if (res.status !== 200) throw new Error(`sign-in failed: ${res.status}`);
    return phone;
  }

  async completeDetails(overrides: Record<string, unknown> = {}) {
    return this.put("/api/me/details", { ...validDetails, ...overrides });
  }

  async completeAvailability(answers = allAnswers("yes"), note = "") {
    return this.put("/api/availability", { answers, note });
  }
}

export const validDetails = {
  firstName: "Robin",
  lastName: "Tester",
  email: "Robin@Example.com",
  onSignal: true,
  signalUsername: "robin.01",
  wantsPlusOne: false,
  consent: true,
};

export const OPTION_IDS = ["jul-02", "jul-09", "jul-16", "jul-23"];
export const allAnswers = (answer: string) =>
  Object.fromEntries(OPTION_IDS.map((id) => [id, answer]));

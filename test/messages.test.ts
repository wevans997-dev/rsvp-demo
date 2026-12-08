import { describe, expect, it } from "vitest";
import { displayName, formatDateRange } from "../src/shared/format";
import { type ConfirmationData, confirmationEmail } from "../src/shared/messages";

const data: ConfirmationData = {
  firstName: "Robin",
  lastName: "Tester",
  phone: "+12025550147",
  email: "robin@example.com",
  onSignal: true,
  signalUsername: null,
  wantsPlusOne: true,
  plusOneName: "Sam",
  answers: [
    { startDate: "2027-02-05", endDate: "2027-02-07", answer: "yes" },
    { startDate: "2027-02-12", endDate: "2027-02-14", answer: null },
  ],
  note: "Late Friday",
  guestUrl: "https://example.com/guest",
};

describe("formatting", () => {
  it("formats date ranges without shifting days", () => {
    expect(formatDateRange("2027-02-05", "2027-02-07")).toBe("Feb 5 to 7, 2027");
    expect(formatDateRange("2027-01-30", "2027-02-01")).toBe("Jan 30 to Feb 1, 2027");
    expect(formatDateRange("2026-12-31", "2027-01-02")).toBe("Dec 31, 2026 to Jan 2, 2027");
  });

  it("shows other guests a first name and last initial only", () => {
    expect(displayName("Jordan", "Avery")).toBe("Jordan A.");
    expect(displayName(" Ana ", " de la Cruz")).toBe("Ana D.");
  });
});

describe("confirmation messages", () => {
  it("gives the email a plain-text body with the privacy reminder", () => {
    const email = confirmationEmail(data);
    expect(email.subject).toContain("we have your answers");
    expect(email.text).not.toContain("Snow sport");
    expect(email.text).toContain("private event");
  });

  it("escapes guest-supplied text in the HTML email", () => {
    const email = confirmationEmail({
      ...data,
      firstName: "<script>alert(1)</script>",
      note: 'x" onmouseover="y <b>bold</b> & more',
    });
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<b>bold</b>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).toContain("&amp; more");
  });
});

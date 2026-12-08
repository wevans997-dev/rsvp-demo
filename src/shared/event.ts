import type { Venue } from "./api";

/**
 * Event wording used by both the site and outgoing messages.
 * The event is fictional: this is the demo site. The title is set here only.
 *
 * Nothing in this file may name the venue or its area: this file is part of the public
 * bundle, and the venue is shown only past the event password. Wording that needs it has
 * `{venue}` and `{region}` slots; fill them with `withVenue` and the venue the server sends.
 */
export const EVENT = {
  title: "Alex & Sam’s Summer Weekend",
  /** The mark on the masthead and the public entrance. Rendered as A, a small &, S. */
  monogram: "A&S",
  hosts: "Alex and Sam",
  when: "July 2027",
  privacyNotice:
    "This is a private event. Please do not share the link, the password or any details.",
  /**
   * Consent wording shown beside the tick box on the details form. If the wording
   * changes, bump the version: each guest's record stores the version they agreed to.
   */
  consentText:
    "I agree to receive texts and emails about this event at the number and address above. Message and data rates may apply. Reply STOP to stop texts.",
  consentVersion: "2026-11-v1",
} as const;

/** Fills the `{venue}` and `{region}` slots in a piece of wording. */
export function withVenue(text: string, venue: Venue): string {
  return text.replaceAll("{venue}", venue.name).replaceAll("{region}", venue.region);
}

/** The public entrance. Names the hosts, never the place. */
export const ENTRANCE = {
  eyebrow: "A private invitation",
  heading: ["The weekend", "starts here."],
  body: "Enter the event password from Alex and Sam to open your invitation.",
  field: "Event password",
  submit: "Step inside",
} as const;

/**
 * The invitation shown under the poster, before anyone is asked for a phone number.
 * Written in both hosts' voice, first person plural throughout.
 */
export const INVITATION = {
  /** Describes the poster for people who cannot see it. */
  posterAlt:
    "Alex & Sam’s Summer Weekend at {venue}. String lights hang over a lake at dusk, with a lodge and pine trees on the far shore under a low sun.",
  heroLabel: "Read your invitation",
  eyebrow: "{venue} · July",
  heading: ["A little getaway.", "One long weekend."],
  lead: "We’re getting everyone together at {venue} in {region} this summer, and we’d love to have you there.",
  paragraphs: [
    "Help us choose a July weekend at the lodge. Tell us which weekends work for you, and we’ll send the details once we have a date. You’ll find the weekend plan and travel details here as they come together.",
  ],
  signoff: "See you there,",
  signature: "Alex & Sam",
  signup: {
    label: "Help pick the dates",
    steps: "First, verify your number. Then add your details and availability.",
  },
  artworkLoading: {
    title: "Your weekend is loading.",
    body: "Your invitation is ready to read below.",
  },
  artworkError: {
    title: "Your invitation is ready.",
    body: "The artwork couldn’t load. You can still read the details below.",
    retry: "Try artwork again",
  },
} as const;

/** The signed-in guest page and its editor. */
export const GUEST_PAGE = {
  eyebrow: "Guest information",
  /** "Hey, {firstName}." with the name in the italic gold second voice. */
  greeting: "Hey,",
  intro: "Your details are in. We’re still choosing the weekend.",
  introLocked: "Answers are in and edits are closed. We’ll be in touch with the plan.",
  availabilityHelper: "Dates to come. Your answers help us plan.",
  editAction: "Edit your information",
  privacy: "Only you and the event admins can see your contact details.",
  editHeading: ["Edit your", "details."],
  plusOneHelper: "Your plus-one will share their own availability.",
} as const;

/** Shown on every screen of a demo site. `{password}` and `{code}` come from the server. */
export const DEMO = {
  label: "Demo",
  howTo: "Password {password} · text code {code}",
  note: "A sample event with made-up guests. No texts or emails are sent, everyone who signs in is an admin, and everything resets each night, so please use made-up details.",
} as const;

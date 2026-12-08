import { FormHead, FormShell, Headline } from "../components/Shell";
import { useMe, useSession } from "../session";
import { DetailsForm } from "./DetailsForm";

export function DetailsPage() {
  const session = useSession();
  return (
    <FormShell step={2}>
      <FormHead
        title={<Headline lead="A little" accent="about you." />}
        intro="Tell us who’s coming. All fields are required unless marked optional."
      />
      {/* The route guard moves on to the next step once the session records it. */}
      <DetailsForm me={useMe()} onSaved={(r) => session.progressed(r.nextStep, r.me)} />
    </FormShell>
  );
}

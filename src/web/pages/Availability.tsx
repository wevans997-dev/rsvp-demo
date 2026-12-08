import { FormHead, FormShell, Headline } from "../components/Shell";
import { useNavigate } from "../router";
import { useSession } from "../session";
import { AvailabilityForm } from "./AvailabilityForm";

export function AvailabilityPage() {
  const session = useSession();
  const navigate = useNavigate();
  return (
    <FormShell step={3}>
      <FormHead
        title={<Headline lead="Which weekends" accent="work?" />}
        intro="Pick an answer for each weekend. We’ll settle the final plan together."
      />
      <AvailabilityForm
        onLocked={() => session.lockedChanged(true)}
        onSaved={(r) => {
          session.progressed(r.nextStep);
          navigate("/thank-you", { replace: true });
        }}
      />
    </FormShell>
  );
}

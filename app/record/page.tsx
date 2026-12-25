import RecordView from "@/components/RecordView";
import Updated from "@/components/Updated";
import { getModel } from "@/lib/data";

export default function Page() {
  const weekly = Object.entries(getModel().weekly);
  return (
    <RecordView
      judged={Object.fromEntries(weekly.map(([q, m]) => [q, m.judged ?? 32]))} tested={Object.fromEntries(weekly.map(([q, m]) => [q, m.tests[0].miss]))}
      updated={<Updated ids={["stats", "team_stats", "schedules"]} />}
    />
  );
}

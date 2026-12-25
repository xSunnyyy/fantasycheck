import TeamPlanner from "@/components/TeamPlanner";
import Updated from "@/components/Updated";

export default function Page() {
  return (
    <>
      <TeamPlanner updated={<Updated ids={["stats", "team_stats", "schedules", "injuries", "depth", "rosters"]} />} />
    </>
  );
}

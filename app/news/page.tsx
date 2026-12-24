import NewsView from "@/components/NewsView";
import Updated from "@/components/Updated";

export default function Page() {
  return (
    <>
      <NewsView />
      <Updated ids={["news"]} />
    </>
  );
}

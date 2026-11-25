import { Header } from "@/components/Header";
import { PublicToolList } from "@/components/PublicToolList";

export default function Home() {
  return (
    <>
      <Header />
      <main className="mx-auto max-w-5xl space-y-8 px-4 py-10">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">LendLoop</h1>
          <p className="text-lg text-stone-600">Borrow a drill, lend a ladder. Tools shared between neighbors.</p>
          <p className="text-sm text-stone-500">Sign in to list your own tools or request to borrow one.</p>
        </div>
        <PublicToolList />
      </main>
    </>
  );
}

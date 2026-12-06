import Link from "next/link";

export default function Page() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-cream px-6 py-10">
      <p className="font-serif text-4xl">Rehearse</p>
      <h1 className="mt-6 text-2xl font-semibold">You&apos;re offline</h1>
      <p className="mt-3 leading-relaxed text-muted">
        The pages you&apos;ve already opened can still show. Timing, pace, and filler counts work on this phone. The interviewer and the written coach need a connection.
      </p>
      <Link href="/" className="mt-8 grid h-12 place-items-center rounded-2xl bg-teal font-bold text-white">
        Try home again
      </Link>
    </main>
  );
}

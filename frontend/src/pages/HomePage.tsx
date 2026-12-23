import HealthStatus from '../components/HealthStatus';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">DocMind</h1>
      <p className="mt-2 text-slate-600">
        Ask questions about your team's documents and get answers with exact sources.
      </p>
      <section className="mt-8">
        <h2 className="mb-3 text-sm font-medium text-slate-700">System status</h2>
        <HealthStatus />
      </section>
    </main>
  );
}

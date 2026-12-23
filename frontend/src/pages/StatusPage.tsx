import HealthStatus from '../components/HealthStatus';

export default function StatusPage() {
  return (
    <main className="mx-auto max-w-md px-4 py-16">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">System status</h1>
      <HealthStatus />
    </main>
  );
}

export default function Loading() {
  return (
    <div className="container py-10" aria-hidden="true">
      <div className="h-8 w-48 animate-pulse rounded-full bg-neutral-200" />
      <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="aspect-[3/4] animate-pulse rounded-3xl bg-neutral-200" />
        ))}
      </div>
    </div>
  );
}

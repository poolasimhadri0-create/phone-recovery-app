import './components.css';

export function LoadingSkeleton({ width = '100%', height = 16, borderRadius = 'var(--radius-sm)', style = {} }) {
  return (
    <div
      className="umrn-skeleton"
      aria-hidden="true"
      style={{ width, height, borderRadius, ...style }}
    />
  );
}

export function CardListSkeleton({ count = 3 }) {
  return (
    <div className="umrn-stack-md" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="umrn-card umrn-stack-sm">
          <div className="umrn-row-between">
            <div className="umrn-row" style={{ flex: 1 }}>
              <LoadingSkeleton width={44} height={44} borderRadius="var(--radius-md)" />
              <div className="umrn-stack-sm" style={{ flex: 1 }}>
                <LoadingSkeleton width="55%" height={16} />
                <LoadingSkeleton width="35%" height={12} />
              </div>
            </div>
            <LoadingSkeleton width={70} height={24} borderRadius="var(--radius-full)" />
          </div>
          <LoadingSkeleton width="100%" height={56} borderRadius="var(--radius-md)" />
          <div className="umrn-row">
            <LoadingSkeleton width="50%" height={36} borderRadius="var(--radius-sm)" />
            <LoadingSkeleton width="50%" height={36} borderRadius="var(--radius-sm)" />
          </div>
        </div>
      ))}
    </div>
  );
}

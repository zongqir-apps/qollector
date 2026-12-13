import { GLASS_MAX, GLASS_MIN } from '../../utils/glassOpacity';

function GlassIndicator({ opacity, className = '', noDrag = false }) {
  const fillPercent = ((opacity - GLASS_MIN) / (GLASS_MAX - GLASS_MIN)) * 100;
  return (
    <div
      className={`glass-indicator ${className}`.trim()}
      data-tauri-drag-region={noDrag ? 'false' : undefined}
    >
      <div className="glass-indicator-track">
        <div
          className="glass-indicator-fill"
          style={{ width: `${Math.max(0, Math.min(100, fillPercent))}%` }}
        />
      </div>
      <span className="glass-indicator-value">{Math.round(opacity * 100)}%</span>
    </div>
  );
}

export default GlassIndicator;

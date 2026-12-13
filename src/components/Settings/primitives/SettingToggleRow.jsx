function SettingToggleRow({
  label,
  description = null,
  badge = null,
  checked = false,
  disabled = false,
  onChange,
  className = 'sg-row setting-toggle-row',
  indented = false,
}) {
  const rowClass = `${className}${indented ? ' setting-toggle-row-indented' : ''}`.trim();
  return (
    <label className={rowClass}>
      <span className="toggle-label-group">
        {badge ? (
          <span className="toggle-title-inline">
            <span className="toggle-label">{label}</span>
            <span className="beta-badge">{badge}</span>
          </span>
        ) : (
          <span className="toggle-label">{label}</span>
        )}
        {description && <span className="toggle-desc">{description}</span>}
      </span>
      <span className="toggle-switch">
        <input
          type="checkbox"
          checked={Boolean(checked)}
          disabled={disabled}
          onChange={(event) => onChange?.(event.target.checked, event)}
        />
        <span className="toggle-slider" />
      </span>
    </label>
  );
}

export default SettingToggleRow;

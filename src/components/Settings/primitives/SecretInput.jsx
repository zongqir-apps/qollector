import { Eye, EyeOff } from 'lucide-react';

function SecretInput({
  value,
  onChange,
  placeholder = '',
  show,
  onToggleShow,
  showLabel,
  hideLabel,
  onlyToggleWhenNonEmpty = false,
  disabled = false,
  id = undefined,
}) {
  const shouldShowToggle = !onlyToggleWhenNonEmpty || Boolean(value);
  return (
    <div className="password-input-wrapper">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.value, event)}
        placeholder={placeholder}
        className="setting-input"
      />
      {shouldShowToggle && (
        <button
          type="button"
          onClick={onToggleShow}
          className="password-toggle-btn"
          aria-label={show ? hideLabel : showLabel}
          aria-pressed={Boolean(show)}
          title={show ? hideLabel : showLabel}
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      )}
    </div>
  );
}

export default SecretInput;

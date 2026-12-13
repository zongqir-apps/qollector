import { ChevronDown, ChevronRight } from 'lucide-react';

function CollapsibleSection({
  title,
  collapsed,
  onToggle,
  children,
  wrapInContent = false,
}) {
  const inner = (
    <>
      <button
        type="button"
        className="setting-group-title section-title collapsible-title"
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        {collapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        <span>{title}</span>
      </button>
      {!collapsed && children}
    </>
  );

  if (wrapInContent) {
    return <div className="settings-content">{inner}</div>;
  }
  return inner;
}

export default CollapsibleSection;

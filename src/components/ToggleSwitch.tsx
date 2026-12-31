interface Props {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
}

export function ToggleSwitch({ checked, onChange, label, description }: Props) {
  return (
    <label className="switch-row">
      <div className="switch-text">
        <span className="switch-label">{label}</span>
        {description && <span className="switch-desc">{description}</span>}
      </div>
      <span className="switch-control">
        <input
          type="checkbox"
          className="switch-input"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className={`switch-track ${checked ? "on" : ""}`} aria-hidden="true">
          <span className="switch-thumb" />
        </span>
      </span>
    </label>
  );
}

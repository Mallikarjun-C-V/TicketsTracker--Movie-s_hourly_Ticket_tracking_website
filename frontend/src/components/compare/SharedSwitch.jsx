export default function SharedSwitch({ checked, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`cc-switch${checked ? ' is-on' : ''}`}
      onClick={() => onChange(!checked)}
      title="On: only the time all the movies were tracked together. Off: the whole combined timeline, including times when only some were tracked."
    >
      <span className="cc-switch-track"><i /></span>
      <span>Shared time only</span>
    </button>
  );
}

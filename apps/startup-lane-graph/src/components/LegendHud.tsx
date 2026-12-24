export function LegendHud() {
  return (
    <footer
      className="legend-hud glass-panel"
      aria-label="Atlas visual legend"
    >
      <span className="legend-item">
        <span className="legend-swatch legend-swatch--plate" aria-hidden="true" />
        Continents
      </span>
      <span className="legend-item">
        <span className="legend-swatch legend-swatch--country" aria-hidden="true" />
        Countries
      </span>
      <span className="legend-item">
        <span className="legend-swatch legend-swatch--city" aria-hidden="true" />
        Cities
      </span>
      <span className="legend-item">
        <span className="legend-swatch legend-swatch--road" aria-hidden="true" />
        Roads &amp; Traffic
      </span>
      <span className="legend-item">
        <span className="legend-swatch legend-swatch--beacon" aria-hidden="true" />
        Bottlenecks
      </span>
      <span className="legend-item">
        <span className="legend-swatch legend-swatch--frontier" aria-hidden="true" />
        Frontier Altitude (TRL 1–9)
      </span>
      <span className="legend-hint">Drag orbit · Scroll zoom · Click inspect</span>
    </footer>
  );
}

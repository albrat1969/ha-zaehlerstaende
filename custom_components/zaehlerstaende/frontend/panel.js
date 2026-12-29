// Rahmen für die Seitenleiste: lädt die App in einem eigenen Dokument und reicht `hass` durch.
class ZaehlerstaendePanel extends HTMLElement {
  set hass(hass) { this._hass = hass; this._frame?.contentWindow?.zaehlerstaendeHass?.(hass); }
  get hass() { return this._hass; }
  set narrow(v) { this._narrow = v; this._frame?.contentWindow?.zaehlerstaendeHass?.(this._hass); }
  get narrow() { return this._narrow; }
  set panel(p) { this._panel = p; this._mount(); }
  connectedCallback() { this._mount(); }
  toggleMenu() { this.dispatchEvent(new CustomEvent('hass-toggle-menu', { bubbles: true, composed: true })); }
  _mount() {
    if (this._frame || !this._panel || !this.isConnected) return;
    // Home Assistant gibt dem Bereich keine feste Höhe, daher vom Bildschirm abzüglich der Geräteränder ausgehen
    this.style.cssText = 'display:block;height:calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px))';
    const f = this._frame = document.createElement('iframe');
    f.title = 'Zählerstände'; f.style.cssText = 'border:0;width:100%;height:100%;display:block';
    f.host = this; f.src = this._panel.config.base + '/index.html';
    this.append(f);
  }
}
if (!customElements.get('zaehlerstaende-panel')) customElements.define('zaehlerstaende-panel', ZaehlerstaendePanel);

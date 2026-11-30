import { QRCodeSVG } from 'qrcode.react'

export function AuthenticatorSetup({ setupKey, setupUri }: { setupKey: string; setupUri?: string }) {
  return (
    <div className="authenticator-setup">
      {setupUri ? (
        <QRCodeSVG
          className="authenticator-qr"
          value={setupUri}
          size={256}
          level="M"
          marginSize={4}
          role="img"
          aria-label="Authenticator setup QR code"
          title="Scan with your authenticator app"
        />
      ) : <p className="help">Use the setup key below to add your account manually.</p>}
      <details className="authenticator-manual" open={setupUri ? undefined : true}>
        <summary>Can’t scan the code?</summary>
        <div className="field">
          <label className="label" htmlFor="setup-key">Authenticator setup key</label>
          <textarea className="input authenticator-key" id="setup-key" value={setupKey} readOnly autoComplete="off" rows={2} />
          <span className="help">Add an account manually in your authenticator app. Enter this key and choose time-based codes.</span>
        </div>
      </details>
    </div>
  )
}

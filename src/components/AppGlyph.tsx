const tones = ['', ' eli-glyph-sand', ' eli-glyph-sage']

/** Zeichen einer App: erster Buchstabe auf einem farbigen Quadrat, stabil je Projekt-ID. */
export function AppGlyph({ id, name }: { id: string; name?: string }) {
  const sum = [...id].reduce((total, character) => total + character.charCodeAt(0), 0)

  return (
    <span className={`eli-glyph${tones[sum % tones.length]}`} aria-hidden="true">
      {(name || '?').trim().charAt(0).toUpperCase()}
    </span>
  )
}

import { type LetterLayout, placeholderParts } from '@rcms/core';

/** Text with every `[placeholder]` highlighted, so nothing unfinished goes unnoticed. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {placeholderParts(text).map((p, i) =>
        p.placeholder ? (
          <mark key={i} className="rounded bg-amber-200 px-0.5 text-amber-950">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** A letter laid out by @rcms/core buildLetter, as it will print (S8.1, S8.2). */
export function LetterPreview({
  letter,
  label,
  logoSrc,
  draftMark,
}: {
  letter: LetterLayout;
  label: string;
  /** A data URL of the letterhead logo. */
  logoSrc?: string | null;
  /** Shown at the top while the letter is a draft. */
  draftMark?: string | null;
}) {
  return (
    <figure
      aria-label={label}
      lang={letter.language}
      className="rounded-md border border-slate-300 bg-white p-6 font-serif text-sm leading-relaxed text-slate-900 shadow-sm"
    >
      {draftMark ? (
        <p className="text-right font-sans text-xs font-bold text-red-700">{draftMark}</p>
      ) : null}
      <header className="border-b-4 border-double border-slate-800 pb-2 text-center">
        {logoSrc ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small data URL, not a remote image
          <img src={logoSrc} alt="" className="mx-auto mb-1 max-h-14 max-w-48 object-contain" />
        ) : null}
        <p className="text-base font-bold uppercase">
          <Marked text={letter.letterhead.name} />
        </p>
        {letter.letterhead.lines.map((l, i) => (
          <p key={i} className="text-xs">
            <Marked text={l} />
          </p>
        ))}
      </header>
      <p className="mt-4 text-right">{letter.placeAndDate}</p>
      <table className="mt-2">
        <tbody>
          {letter.fields.map((f) => (
            <tr key={f.label}>
              <td className="pr-2 align-top">{f.label}</td>
              <td className="pr-2 align-top">:</td>
              <td>
                <Marked text={f.value} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4">
        <p>{letter.toLabel}</p>
        {letter.addressee.map((l, i) => (
          <p key={i}>
            <Marked text={l} />
          </p>
        ))}
      </div>
      <p className="mt-4">{letter.salutation}</p>
      {letter.body.map((p, i) => (
        <p key={i} className="mt-2 text-justify whitespace-pre-line">
          <Marked text={p} />
        </p>
      ))}
      <p className="mt-6">{letter.closing}</p>
      <div className="mt-12">
        <p className="font-semibold underline">
          <Marked text={letter.signatory.name} />
        </p>
        <p>
          <Marked text={letter.signatory.title} />
        </p>
      </div>
      {letter.cc ? (
        <div className="mt-4 text-xs">
          <p>{letter.cc.label}:</p>
          <ol className="list-decimal pl-5">
            {letter.cc.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </figure>
  );
}

/** A data URL for a stored logo, for previews. */
export const logoDataUrl = (logo: { bytes: Uint8Array; mimeType: string } | null) =>
  logo ? `data:${logo.mimeType};base64,${Buffer.from(logo.bytes).toString('base64')}` : null;

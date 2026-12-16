import type { LetterLayout } from '@rcms/core';

/** A letter laid out by @rcms/core buildLetter, as it will print (S8.1). */
export function LetterPreview({ letter, label }: { letter: LetterLayout; label: string }) {
  return (
    <figure
      aria-label={label}
      lang={letter.language}
      className="rounded-md border border-slate-300 bg-white p-6 font-serif text-sm leading-relaxed text-slate-900 shadow-sm"
    >
      <header className="border-b-2 border-slate-800 pb-2 text-center">
        <p className="text-base font-bold uppercase">{letter.letterhead.name}</p>
        {letter.letterhead.lines.map((l, i) => (
          <p key={i} className="text-xs">
            {l}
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
              <td>{f.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4">
        <p>{letter.toLabel}</p>
        {letter.addressee.map((l, i) => (
          <p key={i}>{l}</p>
        ))}
      </div>
      <p className="mt-4">{letter.salutation}</p>
      {letter.body.map((p, i) => (
        <p key={i} className="mt-2 text-justify">
          {p}
        </p>
      ))}
      <p className="mt-6">{letter.closing}</p>
      <div className="mt-12">
        <p className="font-semibold underline">{letter.signatory.name}</p>
        <p>{letter.signatory.title}</p>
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

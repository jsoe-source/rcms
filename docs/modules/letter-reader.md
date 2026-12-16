# Regulator letter reader (S7.5)

Draft a summary, the asks and the deadline from a regulator's letter attached to a regulatory event. Decision record: ADR 0036. Feature switch: **Letter summary** in Settings → AI features.

## Flow

1. On a regulatory event (letter received, query or examination) with the letter attached, the **AI letter reader** card offers *Read letter with AI*. It needs the `ai.review` and `obligation.write` permissions.
2. `/events/[id]/letter`: choose which file is the letter and press *Read letter*. Names, NIK, NPWP, phone numbers, emails and account numbers are masked before sending.
3. Review the draft beside the letter. The asks are highlighted in amber and the deadline in blue. The draft shows:
   - the summary, which you can edit and which is saved as the event description;
   - the reference number (editable), and the letter date checked against the event date;
   - each ask with its quote;
   - the deadline wording, and the date RCMS counted on the company calendar, with the holidays it skipped.
4. Set **Respond by** and **Risk of the response**, then *Apply to event*. The event is updated and the response obligation (S5.2) is created or moved, owned by the event's internal PIC. Or discard the draft with a reason.
5. An ask with its own deadline has *Create an obligation for this*, which opens the obligation form pre-filled.

Reading again replaces a draft nobody has decided on. After applying, the page shows the applied draft read-only.

## Rules

- The model never sets a date. `countPeriod` counts working or calendar days from the event date. Working days need the company's cuti bersama setting and a holiday list for the year (2026 and 2027 now).
- Nothing changes on the event until *Apply*. Applying records which proposed values the person changed (`ai_suggestion.decision_note` and the audit event `regulatory_event.ai_letter_applied`).
- Letter text is never stored or logged; it is read from storage when the page opens.

## Problems shown

| Problem | Meaning |
| --- | --- |
| not_extractable | The file is not PDF, Word or text (images and saved emails are not read yet) |
| no_text | A scanned PDF without a text layer (OCR comes in S7.2b) |
| too_long | More than 60,000 characters; attach the letter alone |
| decided | Someone already applied or discarded the draft |

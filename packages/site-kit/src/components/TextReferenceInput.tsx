'use client';

import { useId, useState, type ReactNode } from 'react';
import type { MetadataReference, MetadataTextValue, ResolvedText, TranslationReference } from '@mosaic-base/site-contract';

export type TextReferenceInputValue = { text: string; reference: MetadataReference | MetadataTextValue | null };
type Reference = TextReferenceInputValue['reference'];
type Controls = { writeText(text: string): void; writeReference(reference: Reference): void };

export type TextReferenceInputProps = {
  id?: string;
  value: TextReferenceInputValue;
  onChange(value: TextReferenceInputValue): void;
  disabled?: boolean;
  maxLength?: number;
  preview?: ResolvedText;
  renderEditor?(controls: Controls): ReactNode;
  renderPicker?(controls: {
    close(): void;
    insert(reference: MetadataReference | TranslationReference, mode: 'replace' | 'insert'): void;
  }): ReactNode;
  labels?: { insert: string; edit: string; direct: string };
};

export function TextReferenceInput({ value, onChange, renderEditor, ...props }: TextReferenceInputProps) {
  const writeText = (text: string) => onChange({ text, reference: null });
  const writeReference = (reference: Reference) => {
    if (reference?.kind === 'text' && reference.parts.every(part => typeof part === 'string')) writeText(reference.parts.join(''));
    else onChange({ text: value.text, reference });
  };
  if (renderEditor) return renderEditor({ writeText, writeReference });
  return <DefaultEditor {...props} value={value} writeText={writeText} writeReference={writeReference} />;
}

function DefaultEditor({ id, value, disabled, maxLength = 100, labels, preview, renderPicker, writeText, writeReference }:
  Omit<TextReferenceInputProps, 'onChange' | 'renderEditor'> & Controls) {
  const panel = useId();
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState<{ from: number; to: number }>();
  const reference = value.reference;
  const parts = reference?.kind === 'text' ? reference.parts : reference ? [reference] : [];

  return <div>
    {reference ? <>
      <output id={id}><ResolvedTextView value={preview ?? { text: value.text }} /></output>
      <button type="button" disabled={disabled} onClick={() => writeText(value.text)}>{labels?.direct ?? 'Use direct text'}</button>
    </> : <input id={id} value={value.text} maxLength={maxLength} disabled={disabled}
      onChange={event => {
        const { value: text, selectionStart } = event.currentTarget;
        const index = selectionStart ?? text.length;
        if (renderPicker && text.slice(index - 2, index) === '{{') {
          writeText(text.slice(0, index - 2) + text.slice(index));
          setCursor({ from: index - 2, to: index - 2 });
          setOpen(true);
        } else writeText(text);
      }}
      onSelect={event => {
        const { selectionStart, selectionEnd } = event.currentTarget;
        if (selectionStart !== null && selectionEnd !== null) setCursor({ from: selectionStart, to: selectionEnd });
      }} />}
    {renderPicker && <button type="button" disabled={disabled} aria-expanded={open} aria-controls={panel}
      onClick={() => setOpen(current => !current)}>
      {reference ? labels?.edit ?? 'Edit reference' : labels?.insert ?? 'Insert reference'}
    </button>}
    {open && !disabled && renderPicker && <div id={panel} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
      {renderPicker({
        close: () => setOpen(false),
        insert(next, mode) {
          const { from, to } = cursor ?? { from: value.text.length, to: value.text.length };
          writeReference({ kind: 'text', parts: mode === 'replace' ? [next]
            : reference ? [...parts, next] : [value.text.slice(0, from), next, value.text.slice(to)] });
          setOpen(false);
        },
      })}
    </div>}
  </div>;
}

export function ResolvedTextView({ value }: { value: ResolvedText }) {
  return <bdi lang={value.locale}>{value.text}</bdi>;
}

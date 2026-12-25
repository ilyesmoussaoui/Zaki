import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AmountField, DateField } from './fields.js';
import { LocaleProvider } from './locale.js';

afterEach(cleanup);

function Typed({ kind }: { kind: 'date' | 'amount' }) {
  const [value, setValue] = useState('');
  const [wire, setWire] = useState<string | null>(null);
  return (
    <LocaleProvider locale="ar" onChange={() => undefined}>
      {kind === 'date' ? (
        <DateField label="champ" value={value} onChange={setValue} />
      ) : (
        <AmountField
          label="champ"
          value={value}
          onChange={(typed, parsed) => {
            setValue(typed);
            setWire(parsed);
          }}
        />
      )}
      <output>{kind === 'date' ? value : wire}</output>
    </LocaleProvider>
  );
}
const type = (value: string) => {
  fireEvent.change(screen.getByLabelText('champ'), { target: { value } });
  return screen.getByRole('status').textContent;
};

describe('fields', () => {
  it('reads a date day first in any language', () => {
    render(<Typed kind="date" />);
    expect(type('03/01/2027')).toBe('2027-01-03');
    expect(type('31/02/2027')).toBe('31/02/2027');
  });
  it('keeps an amount as text, never as a floating number', () => {
    render(<Typed kind="amount" />);
    expect(type('12 345 678 901 234,56')).toBe('12345678901234.56');
    expect(type('douze')).toBe('');
  });
});

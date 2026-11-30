import type { DataType, ValueOptions } from '~/core/types';

import type { SerializedValue } from './inject-types';

export type ConvertedScalar = {
  stringValue: string;
  dataType: DataType;
  options: ValueOptions | null;
};

// Inverse of parseDecimalString in core/utils/publish/publish.ts. Reconstructs
// a decimal string from { exponent, mantissa }. Handles negative mantissas.
function decimalToString(mantissa: string, exponent: number): string {
  if (mantissa === '0' || mantissa === '-0') return '0';
  const negative = mantissa.startsWith('-');
  const abs = negative ? mantissa.slice(1) : mantissa;

  if (exponent >= 0) {
    const out = abs + '0'.repeat(exponent);
    return negative ? `-${out}` : out;
  }

  const fractionDigits = -exponent;
  if (abs.length > fractionDigits) {
    const dot = abs.length - fractionDigits;
    const out = `${abs.slice(0, dot)}.${abs.slice(dot)}`;
    return negative ? `-${out}` : out;
  }
  const padded = abs.padStart(fractionDigits, '0');
  const out = `0.${padded}`;
  return negative ? `-${out}` : out;
}

// Maps a GRC-20 v2 PropertyValue.value into the local store's flat
// { stringValue, dataType, options } shape. Returns null for value kinds we
// don't yet round-trip (bytes / embedding / schedule / rect).
export function convertSerializedValue(v: SerializedValue): ConvertedScalar | null {
  switch (v.type) {
    case 'text':
      return {
        stringValue: v.value,
        dataType: 'TEXT',
        options: v.language ? { language: v.language } : null,
      };
    case 'boolean':
      return { stringValue: v.value ? '1' : '0', dataType: 'BOOLEAN', options: null };
    case 'integer':
      return {
        stringValue: v.value,
        dataType: 'INTEGER',
        options: v.unit ? { unit: v.unit } : null,
      };
    case 'float':
      return {
        stringValue: String(v.value),
        dataType: 'FLOAT',
        options: v.unit ? { unit: v.unit } : null,
      };
    case 'decimal': {
      const mantissaStr = v.mantissa.type === 'i64' ? v.mantissa.value : null;
      if (mantissaStr === null) {
        console.warn('[inject] dropping big-mantissa decimal value; unsupported in local store');
        return null;
      }
      return {
        stringValue: decimalToString(mantissaStr, v.exponent),
        dataType: 'DECIMAL',
        options: v.unit ? { unit: v.unit } : null,
      };
    }
    case 'date':
      return { stringValue: v.value, dataType: 'DATE', options: null };
    case 'datetime':
      return { stringValue: v.value, dataType: 'DATETIME', options: null };
    case 'time':
      return { stringValue: v.value, dataType: 'TIME', options: null };
    case 'point':
      return {
        stringValue: JSON.stringify({ lon: v.lon, lat: v.lat }),
        dataType: 'POINT',
        options: null,
      };
    case 'bytes':
    case 'embedding':
    case 'schedule':
    case 'rect':
      console.warn(`[inject] skipping unsupported value type: ${v.type}`);
      return null;
  }
}

'use strict';
/*
 * Dinheiro sempre em CENTAVOS inteiros (R$ 12,34 = 1234).
 * Float (0.1 + 0.2 = 0.30000000000000004) nunca entra na conta.
 */
const Money = {
  /** Converte o que a pessoa digitou em centavos. Retorna NaN se for inválido. */
  parse(text, { allowNegative = false } = {}) {
    let s = String(text ?? '').trim().replace(/R\$|\s/g, '');
    if (!s) return NaN;
    let neg = false;
    if (s.startsWith('-') || s.startsWith('−')) { neg = true; s = s.slice(1); }

    if (s.includes(',')) {
      // formato brasileiro: 1.234,56 -> 1234.56
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      // 1.500 ou 12.000.000 -> ponto é separador de milhar
      s = s.replace(/\./g, '');
    }
    // sobrou: 1234 / 1234.5 / 1234.56
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;

    const cents = Math.round(Number(s) * 100);
    if (!Number.isSafeInteger(cents)) return NaN;
    if (neg && !allowNegative) return NaN;
    return neg ? -cents : cents;
  },

  /** 123456 -> "R$ 1.234,56" */
  format(cents) {
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  },

  /** com sinal explícito: "+R$ 10,00" / "−R$ 10,00" */
  formatSigned(cents) {
    const sign = cents > 0 ? '+' : cents < 0 ? '−' : '';
    return sign + Money.format(Math.abs(cents));
  },

  /** versão curta para o calendário: "1,2 mil", "-350" */
  compact(cents) {
    const v = cents / 100;
    return v.toLocaleString('pt-BR', {
      notation: Math.abs(v) >= 1000 ? 'compact' : 'standard',
      maximumFractionDigits: Math.abs(v) >= 1000 ? 1 : 0,
    });
  },

  /** valor para colocar de volta num <input>: "1.234,56" */
  toInput(cents) {
    return (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  },
};

if (typeof module !== 'undefined') module.exports = Money;

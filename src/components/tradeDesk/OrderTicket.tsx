import React, { useMemo, useState } from 'react';
import { useAccountStore } from '../../store/useAccountStore';
import { TRADEABLE_INSTRUMENTS, createInstrumentRegistry, trainingProfile } from '../../lib/orderSimulator/profiles';
import { ORDER_TYPE_COPY, SIMULATED_ACCOUNT_LABEL, ticketModel } from '../../lib/orderSimulator/uiViewModels';
import type { Side } from '../../lib/orderSimulator/types';
import { riskView } from '../../lib/orderSimulator/riskSizing';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useStopAtr } from '../../hooks/useStopAtr';
import { atrStopPrice } from '../../lib/indicators';

/**
 * SIM-UI-01 — the order ticket.
 *
 * The ticket does two things and nothing else: it collects an instruction, and it explains what that
 * instruction will do. It does not hold a position, and it does not decide anything about prices —
 * the model it renders is computed from the account's own last quote.
 *
 * Accessibility (SIM-UI-06) is structural here rather than bolted on: every input has a label, every
 * button is a real button, and the quantity carries its unit and its increment in the label text.
 */

export interface OrderTicketProps {
  symbol: string;
  selectedDate?: string;
  onSubmit: (input: {
    side: Side;
    type: 'MARKET' | 'LIMIT' | 'STOP';
    size: number;
    level: number | null;
    stopLoss: number | null;
    takeProfit: number | null;
  }) => { ok: boolean; error: string | null };
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '10px',
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  color: '#94a3b8',
  marginBottom: '3px',
};

const fieldStyle: React.CSSProperties = {
  background: '#0f172a',
  border: '1px solid #334155',
  color: '#fff',
  borderRadius: '4px',
  padding: '5px 6px',
  fontSize: '12px',
  width: '100%',
};

function SideButton({
  side,
  active,
  onClick,
}: {
  side: Side;
  active: boolean;
  onClick: () => void;
}) {
  const colour = side === 'BUY' ? '#26a69a' : '#ef5350';
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        flex: 1,
        background: active ? colour : 'transparent',
        color: active ? '#fff' : colour,
        border: `1px solid ${colour}`,
        borderRadius: '4px',
        padding: '6px 0',
        fontSize: '12px',
        fontWeight: 700,
        cursor: 'pointer',
      }}
    >
      {side}
    </button>
  );
}

export function OrderTicket({ symbol, selectedDate = '', onSubmit }: OrderTicketProps) {
  const accountState = useAccountStore((s) => s.state);
  const [side, setSide] = useState<Side>('BUY');
  const [type, setType] = useState<'MARKET' | 'LIMIT' | 'STOP'>('MARKET');
  const [size, setSize] = useState(1);
  const [levelText, setLevelText] = useState('');
  const [stopLossText, setStopLossText] = useState('');
  const [takeProfitText, setTakeProfitText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const riskPerTrade = useWorkspaceStore((s) => s.riskPerTrade);
  const setRiskPerTrade = useWorkspaceStore((s) => s.setRiskPerTrade);
  const [riskText, setRiskText] = useState(() => (riskPerTrade === null ? '' : String(riskPerTrade)));

  const atrMultiple = useWorkspaceStore((s) => s.atrMultiple);
  const setAtrMultiple = useWorkspaceStore((s) => s.setAtrMultiple);
  const [atrText, setAtrText] = useState(() => String(atrMultiple));
  const [protectionOpen, setProtectionOpen] = useState(false);
  const atr = useStopAtr(symbol, selectedDate, accountState.nowMs);

  // An instrument with no configured rules gets NO rules. This previously fell back to BTCUSD_RULES,
  // which meant an untradeable symbol was still *displayed* with another instrument's price decimals
  // and size increment — the display half of the rule that SIM-QUOTE-02 forbids: the BTCUSD pilot
  // values are fixtures for that symbol only and are never defaulted onto others.
  const rules = useMemo(() => {
    try {
      return createInstrumentRegistry(TRADEABLE_INSTRUMENTS)(symbol);
    } catch {
      return null;
    }
  }, [symbol]);

  // Everything below this point assumes a configured instrument. An early return states that once,
  // where the compiler can see it, rather than relying on a cast further down.
  if (rules === null) {
    return (
      <section aria-labelledby="ticket-heading" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <header>
          <h2 id="ticket-heading" style={{ fontSize: '13px', margin: 0, color: '#e2e8f0' }}>
            Order ticket — {symbol}
          </h2>
          <p style={{ margin: '3px 0 0', fontSize: '11px', color: '#94a3b8' }}>{SIMULATED_ACCOUNT_LABEL}</p>
        </header>

        {/* The honest state. Previously this instrument rendered a ticket whose bid and ask were both
            em dashes and whose Submit produced an error, because the account has no rules for it. The
            desk now says so up front, in plain language, instead of inviting an instruction it cannot
            accept. */}
        <div
          data-testid="unsupported-instrument"
          role="note"
          style={{
            fontSize: '12px',
            lineHeight: 1.5,
            color: '#fcd34d',
            background: '#1f2937',
            border: '1px solid #4b5563',
            borderLeft: '3px solid #f59e0b',
            borderRadius: '4px',
            padding: '10px',
          }}
        >
          <strong style={{ display: 'block', marginBottom: '4px' }}>
            The simulated account does not trade {symbol}.
          </strong>
          It trades an instrument only when it has that instrument&rsquo;s own rules &mdash; tick size,
          size increment and price distance are never borrowed from another symbol. The pilot evidence
          this simulator was built from covers <strong>BTCUSD</strong> alone, so BTCUSD is the only
          instrument configured here. Nothing has been invented to make {symbol} appear tradeable.
        </div>
      </section>
    );
  }

  const quote = accountState.lastQuoteBySymbol?.[symbol.toUpperCase()] ?? null;
  const level = levelText.trim() === '' ? null : Number(levelText);

  const model = ticketModel({
    symbol,
    side,
    type,
    size,
    level,
    quote,
    nowMs: accountState.nowMs,
    rules,
    profile: trainingProfile(),
  });

  const decimals = model.priceDecimals;

  const parsed = (text: string) => (text.trim() === '' ? null : Number(text));
  const risk = riskView({
    side,
    entry: model.levelRequired ? level : side === 'BUY' ? model.ask : model.bid,
    stop: parsed(stopLossText),
    target: parsed(takeProfitText),
    riskDollars: parsed(riskText),
    size,
    rules,
  });
  const atrStop = atrStopPrice({
    side,
    entry: model.levelRequired ? level : side === 'BUY' ? model.ask : model.bid,
    atr,
    multiple: atrMultiple,
    spread: model.spread,
    tickSize: rules.tickSize,
    decimals,
  });
  const money = (n: number) => '$' + n.toFixed(2);

  const submit = () => {
    const result = onSubmit({
      side,
      type,
      size,
      level: model.levelRequired ? level : null,
      stopLoss: stopLossText.trim() === '' ? null : Number(stopLossText),
      takeProfit: takeProfitText.trim() === '' ? null : Number(takeProfitText),
    });
    setFeedback(result.ok ? 'Instruction sent to the simulated broker.' : result.error);
  };

  return (
    <section aria-labelledby="ticket-heading" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <header>
        <h2 id="ticket-heading" style={{ fontSize: '13px', margin: 0, color: '#e2e8f0' }}>
          Order ticket — {symbol}
        </h2>
        <p style={{ margin: '3px 0 0', fontSize: '11px', color: '#94a3b8' }}>{SIMULATED_ACCOUNT_LABEL}</p>
      </header>

      <div aria-label="Live market" style={{ display: 'flex', gap: '10px', fontSize: '12px', background: '#0f172a', border: '1px solid #334155', borderRadius: '4px', padding: '6px 8px' }}>
        <span>
          Bid <strong data-testid="ticket-bid">{model.bid === null ? '—' : model.bid.toFixed(decimals)}</strong>
        </span>
        <span>
          Ask <strong data-testid="ticket-ask">{model.ask === null ? '—' : model.ask.toFixed(decimals)}</strong>
        </span>
        <span>
          Spread{' '}
          <strong data-testid="ticket-spread">
            {model.spread === null ? '—' : `${model.spread.toFixed(decimals)} (${model.spreadInTicks} ticks)`}
          </strong>
        </span>
        <span title="How long ago the quote this ticket is priced against arrived">
          Age <strong>{model.quoteAgeMs === null ? '—' : `${Math.round(model.quoteAgeMs)} ms`}</strong>
        </span>
      </div>

      <div role="group" aria-label="Order side" style={{ display: 'flex', gap: '6px' }}>
        <SideButton side="BUY" active={side === 'BUY'} onClick={() => setSide('BUY')} />
        <SideButton side="SELL" active={side === 'SELL'} onClick={() => setSide('SELL')} />
      </div>

      <div>
        <span id="ticket-type-label" style={labelStyle}>
          Order type
        </span>
        <div role="radiogroup" aria-labelledby="ticket-type-label" style={{ display: 'flex', gap: '6px' }}>
          {(['MARKET', 'LIMIT', 'STOP'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={type === option}
              onClick={() => setType(option)}
              style={{
                flex: 1,
                background: type === option ? '#1e293b' : 'transparent',
                color: type === option ? '#e2e8f0' : '#94a3b8',
                border: '1px solid #334155',
                borderRadius: '4px',
                padding: '5px 0',
                fontSize: '11px',
                cursor: 'pointer',
              }}
            >
              {ORDER_TYPE_COPY[option].title}
            </button>
          ))}
        </div>
        <p data-testid="type-copy" style={{ margin: '5px 0 0', fontSize: '11px', color: '#94a3b8', lineHeight: 1.4 }}>
          {ORDER_TYPE_COPY[type].consequence}
        </p>
      </div>

      <div style={{ display: 'flex', gap: '8px' }}>
        <div style={{ flex: 1 }}>
          <label htmlFor="ticket-size" style={labelStyle}>
            Quantity ({rules.sizeIncrement} increments, min {rules.minSize})
          </label>
          <input
            id="ticket-size"
            type="number"
            inputMode="decimal"
            step={rules.sizeIncrement}
            min={rules.minSize}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            style={fieldStyle}
          />
        </div>
        {model.levelRequired && (
          <div style={{ flex: 1 }}>
            <label htmlFor="ticket-level" style={labelStyle}>
              {type === 'STOP' ? 'Stop level' : 'Limit level'} ({rules.tickSize} steps)
            </label>
            <input
              id="ticket-level"
              type="number"
              inputMode="decimal"
              step={rules.tickSize}
              value={levelText}
              onChange={(e) => setLevelText(e.target.value)}
              style={fieldStyle}
            />
          </div>
        )}
      </div>

      <details open={protectionOpen} onToggle={(e) => setProtectionOpen(e.currentTarget.open)}>
        <summary style={{ fontSize: '11px', color: '#94a3b8', cursor: 'pointer' }}>
          Protection (optional — off by default)
        </summary>
        <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
          <div style={{ flex: 1 }}>
            <label htmlFor="ticket-sl" style={labelStyle}>
              Stop loss level
            </label>
            <input
              id="ticket-sl"
              type="number"
              inputMode="decimal"
              step={rules.tickSize}
              value={stopLossText}
              onChange={(e) => setStopLossText(e.target.value)}
              style={fieldStyle}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label htmlFor="ticket-tp" style={labelStyle}>
              Take profit level
            </label>
            <input
              id="ticket-tp"
              type="number"
              inputMode="decimal"
              step={rules.tickSize}
              value={takeProfitText}
              onChange={(e) => setTakeProfitText(e.target.value)}
              style={fieldStyle}
            />
          </div>
        </div>
        <p style={{ margin: '5px 0 0', fontSize: '10px', color: '#94a3b8' }}>
          A position is unprotected unless you ask for protection. Leaving these blank sends an entry
          with no attached exits.
        </p>
      </details>

      {/* Risk-based sizing: your dollar risk and stop give the share count; RR shows before you send. */}
      <div aria-label="Risk sizing" data-testid="risk-sizing" style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: '4px', padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <label htmlFor="ticket-risk" style={labelStyle}>Risk per trade (USD)</label>
            <input
              id="ticket-risk"
              data-testid="ticket-risk"
              type="number"
              inputMode="decimal"
              min={0}
              value={riskText}
              onChange={(e) => {
                setRiskText(e.target.value);
                const n = Number(e.target.value);
                setRiskPerTrade(e.target.value.trim() !== '' && n > 0 ? n : null);
              }}
              style={fieldStyle}
            />
          </div>
          <button
            type="button"
            data-testid="ticket-use-risk-size"
            disabled={risk.sharesForRisk === null}
            onClick={() => { if (risk.sharesForRisk !== null) setSize(risk.sharesForRisk); }}
            style={{
              flex: 1,
              background: risk.sharesForRisk === null ? 'transparent' : '#1e293b',
              color: risk.sharesForRisk === null ? '#64748b' : '#e2e8f0',
              border: '1px solid #334155',
              borderRadius: '4px',
              padding: '5px 0',
              fontSize: '11px',
              cursor: risk.sharesForRisk === null ? 'default' : 'pointer',
            }}
          >
            {risk.sharesForRisk === null ? 'Set risk and a stop loss' : 'Use ' + risk.sharesForRisk + ' shares'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}>
            <label htmlFor="ticket-atr-multiple" style={labelStyle}>Stop distance (x ATR)</label>
            <input
              id="ticket-atr-multiple"
              data-testid="ticket-atr-multiple"
              type="number"
              inputMode="decimal"
              min={0}
              step={0.1}
              value={atrText}
              onChange={(e) => {
                setAtrText(e.target.value);
                if (Number(e.target.value) > 0) setAtrMultiple(Number(e.target.value));
              }}
              style={fieldStyle}
            />
          </div>
          <button
            type="button"
            data-testid="ticket-use-atr-stop"
            disabled={atrStop === null}
            title="5-minute ATR (14) from closed regular-hours candles, plus the spread"
            onClick={() => { if (atrStop !== null) { setStopLossText(atrStop.toFixed(decimals)); setProtectionOpen(true); } }}
            style={{
              flex: 1,
              background: atrStop === null ? 'transparent' : '#1e293b',
              color: atrStop === null ? '#64748b' : '#e2e8f0',
              border: '1px solid #334155',
              borderRadius: '4px',
              padding: '5px 0',
              fontSize: '11px',
              cursor: atrStop === null ? 'default' : 'pointer',
            }}
          >
            {atrStop === null ? (atr === null ? 'No ATR yet' : 'No price yet') : 'Stop at ' + atrStop.toFixed(decimals)}
          </button>
        </div>
        <div style={{ fontSize: '11px', color: '#cbd5e1', display: 'flex', gap: '12px' }}>
          <span>5m ATR: <strong data-testid="ticket-atr">{atr === null ? '—' : atr.toFixed(decimals)}</strong></span>
          <span>Risk at this size: <strong data-testid="ticket-risk-at-size">{risk.riskAtSize === null ? '—' : money(risk.riskAtSize)}</strong></span>
          <span>RR: <strong data-testid="ticket-rr">{risk.rr === null ? '—' : risk.rr.toFixed(2)}</strong></span>
        </div>
        {risk.problem && <div data-testid="ticket-risk-problem" style={{ fontSize: '11px', color: '#fbbf24' }}>{risk.problem}</div>}
      </div>

      {/* Instrument rules carry their own provenance, and an assumed price grid must say so. The
          equity tick size and size increment are not in the pilot evidence — only BTCUSD's are — so a
          ticket that quietly presented 0.01 / 1 as observed would be overclaiming. */}
      <div aria-label="Instrument rules" data-testid="ticket-instrument-provenance"
           style={{ fontSize: '11px', color: '#94a3b8' }}>
        Price grid: tick {rules.tickSize}, size step {rules.sizeIncrement} —{' '}
        <span style={{ opacity: 0.75 }}>({rules.provenance})</span>
        {rules.provenance === 'TRAINING_ASSUMPTION' && (
          <span> — the pilot measured BTCUSD, not this instrument.</span>
        )}
      </div>

      <div aria-label="Estimated delay" style={{ fontSize: '11px', color: '#94a3b8' }}>
        Estimated delay: <strong data-testid="ticket-delay">{model.estimatedDelay.value} ms</strong> —{' '}
        <span data-testid="ticket-profile">{model.profileLabel}</span>{' '}
        <span style={{ opacity: 0.75 }}>({model.estimatedDelay.provenance})</span>
      </div>

      {model.errors.length > 0 && (
        <ul data-testid="ticket-errors" style={{ margin: 0, paddingLeft: '16px', color: '#fbbf24', fontSize: '11px' }}>
          {model.errors.map((error) => (
            <li key={error.code}>{error.message}</li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={!model.canSubmit}
        aria-disabled={!model.canSubmit}
        style={{
          background: model.canSubmit ? (side === 'BUY' ? '#26a69a' : '#ef5350') : '#334155',
          color: model.canSubmit ? '#fff' : '#94a3b8',
          border: 'none',
          borderRadius: '4px',
          padding: '8px 0',
          fontSize: '12px',
          fontWeight: 700,
          cursor: model.canSubmit ? 'pointer' : 'not-allowed',
        }}
      >
        Submit {side} {type}
      </button>

      {feedback && (
        <p role="status" data-testid="ticket-feedback" style={{ margin: 0, fontSize: '11px', color: '#94a3b8' }}>
          {feedback}
        </p>
      )}
    </section>
  );
}

/** Risk-based sizing on the order ticket. */
import { describe, it, expect } from 'vitest';
import { riskView } from '../../src/lib/orderSimulator/riskSizing';

const rules = { sizeIncrement: 1, minSize: 1 };

describe('riskView', () => {
  it('works out the shares from the dollar risk and the stop, rounded down', () => {
    const v = riskView({ side: 'BUY', entry: 130.2, stop: 129.7, target: 131.7, riskDollars: 100, size: 10, rules });
    expect(v.riskPerShare).toBe(0.5);
    expect(v.sharesForRisk).toBe(200);
    expect(v.riskAtSize).toBe(5);
    expect(v.rr).toBe(3);
    expect(v.problem).toBeNull();
  });

  it('a sell has its stop above the entry', () => {
    const v = riskView({ side: 'SELL', entry: 130, stop: 130.75, target: 128.5, riskDollars: 150, size: 1, rules });
    expect(v.sharesForRisk).toBe(200);
    expect(v.rr).toBe(2);
  });

  it('says so when the stop or target is on the wrong side', () => {
    expect(riskView({ side: 'BUY', entry: 130, stop: 131, target: null, riskDollars: 100, size: 1, rules }).problem)
      .toBe('For a buy, the stop loss must be below the entry.');
    const v = riskView({ side: 'BUY', entry: 130, stop: 129, target: 129.5, riskDollars: 100, size: 1, rules });
    expect(v.rr).toBeNull();
    expect(v.problem).toBe('For a buy, the take profit must be above the entry.');
  });

  it('gives no size when the risk is smaller than one share\'s risk', () => {
    expect(riskView({ side: 'BUY', entry: 130, stop: 120, target: null, riskDollars: 5, size: 1, rules }).sharesForRisk).toBeNull();
  });

  it('respects the size step', () => {
    expect(riskView({ side: 'BUY', entry: 100, stop: 99, target: null, riskDollars: 0.37, size: 1, rules: { sizeIncrement: 0.01, minSize: 0.01 } }).sharesForRisk).toBe(0.37);
  });

  it('needs a stop and an entry', () => {
    const v = riskView({ side: 'BUY', entry: null, stop: 129, target: null, riskDollars: 100, size: 1, rules });
    expect(v.sharesForRisk).toBeNull();
    expect(riskView({ side: 'BUY', entry: 130, stop: null, target: null, riskDollars: 100, size: 1, rules }).riskAtSize).toBeNull();
  });
});

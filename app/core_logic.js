/**
 * 지켜줘! 홈즈 — 핵심 계산 로직
 *
 * 서비스 화면에서 쓰는 계산 중, 분석 결과와 직접 이어지는 부분만 뽑은 파일입니다.
 * (화면 · 디자인 · 캐릭터 코드는 포함하지 않았습니다.)
 *
 * 입력: data/processed/서비스_예측표_2026Q3.csv 의 한 줄(단지 · 면적)
 *       data/processed/시장시나리오_구별.csv
 * 실행: node core_logic.js   → 아래 예시 결과를 출력합니다.
 */

/* ---------- 1. 만기 때 예상 시세 (2계층 모델) ----------
 * 만기 시세 = 지금 시세 × (1 + 구 시장 시나리오 + 단지 상대 변화율)
 * 단지 상대 변화율은 모델이 예측한 하위 10% · 중앙값 · 상위 10% 세 개라서 결과도 범위로 나옵니다. */
function forecast(now, market, rel) {
  return {
    p10: now * (1 + market + rel.q10),   // 많이 내릴 때
    p50: now * (1 + market + rel.q50),   // 중간
    p90: now * (1 + market + rel.q90),   // 많이 오를 때
  };
}

/* ---------- 2. 돌려받기 신호 (신호등) ----------
 * 위험: 보증금 > 예상 시세 중간값, 또는 보증금이 집값의 80% 이상
 * 주의: 보증금 > 예상 시세 하단
 * 안전: 보증금 ≤ 예상 시세 하단
 * (서비스 판단 기준이며, 실제 보증사고 자료로 검증한 기준은 아닙니다.) */
function signal(deposit, fc, jeonseRatio, now) {
  const toHouse = jeonseRatio ? deposit / (now / jeonseRatio) : null;   // 보증금 ÷ 매매가
  if (deposit > fc.p50) return { level: '위험', note: `보통만 돼도 ${won(deposit - fc.p50)} 모자라요` };
  if (toHouse !== null && toHouse >= 0.8) return { level: '위험', note: `보증금이 집값의 ${Math.round(toHouse * 100)}%예요` };
  if (deposit > fc.p10) return { level: '주의', note: `많이 내리면 ${won(deposit - fc.p10)} 모자라요` };
  return { level: '안전', note: `많이 내려도 ${won(fc.p10 - deposit)} 여유` };
}

/* ---------- 3. 만기 때 더 낼 돈 · 저축 퀘스트 ----------
 * 갱신권으로 재계약: 인상은 법정 상한 5%까지 → min(시세 차이, 보증금 × 5%)
 * 이사 (또는 갱신권을 이미 쓴 경우): 시세 차이 전부
 * 매달 모을 돈 = 목표 금액 ÷ 만기까지 남은 개월 수 */
function savingQuest(deposit, fc, { couponLeft = true, monthsPassed = 0 } = {}) {
  const gap = fc.p50 - deposit;
  const move = Math.max(0, gap);
  const renew = couponLeft ? Math.max(0, Math.min(gap, deposit * 0.05)) : move;
  const left = Math.max(1, 24 - Math.min(Math.max(monthsPassed, 0), 24));
  return { renew, move, left, monthlyRenew: renew / left, monthlyMove: move / left };
}

/* ---------- 4. 재계약 결말 확률 (줄다리기) ----------
 * EDA H5의 로지스틱 회귀 계수를 그대로 사용합니다.
 * x = ln(1 + 시장 변화) × 10  → 시세가 약 10% 오를 때마다 1씩 커짐
 * 인하 오즈비 e^-1.0098 ≈ 0.36 · 딱 5% 인상 오즈비 e^0.5428 ≈ 1.72 */
const LOGIT = { cut: [-1.7719, -1.0098], five: [-1.2318, 0.5428] };
const sigmoid = z => 1 / (1 + Math.exp(-z));
function renewalOdds(market) {
  const x = Math.log(1 + market) * 10;
  return {
    cut: sigmoid(LOGIT.cut[0] + LOGIT.cut[1] * x),     // 보증금을 깎을 확률
    five: sigmoid(LOGIT.five[0] + LOGIT.five[1] * x),  // 딱 5% 올릴 확률
  };
}

/* ---------- 도우미 ---------- */
function won(v) {   // 만원 단위 → "1억 2,345만원"
  v = Math.round(v); const e = Math.floor(Math.abs(v) / 10000), r = Math.abs(v) % 10000;
  return (v < 0 ? '−' : '') + (e ? e + '억' : '') + (r ? (e ? ' ' : '') + r.toLocaleString() + '만' : '') + '원';
}

/* ---------- 예시: 송파구 헬리오시티 84.95㎡, 보증금 = 지금 시세 ---------- */
if (require.main === module) {
  const SONGPA = { 나쁨: -0.177821, 보통: 0.153846, 좋음: 0.493333, 최악: -0.27 };   // 시장시나리오_구별.csv
  const row = { now: 127500, rel: { q10: -0.105683, q50: 0.007093, q90: 0.10025 } }; // 서비스 예측표의 한 줄
  const deposit = 127500;

  for (const [name, m] of Object.entries(SONGPA)) {
    const fc = forecast(row.now, m, row.rel);
    const s = signal(deposit, fc, null, row.now);
    console.log(`${name.padEnd(2)} | 만기 시세 ${won(fc.p10)} ~ ${won(fc.p90)} (중간 ${won(fc.p50)}) | ${s.level}: ${s.note}`);
  }
  const q = savingQuest(deposit, forecast(row.now, SONGPA.보통, row.rel), { monthsPassed: 2 });
  console.log(`\n저축 퀘스트(보통, 22개월 남음) | 갱신권: ${won(q.renew)} → 매달 ${won(q.monthlyRenew)} | 이사: ${won(q.move)} → 매달 ${won(q.monthlyMove)}`);
  const o = renewalOdds(SONGPA.보통);
  console.log(`재계약 결말(보통) | 인하 ${(o.cut * 100).toFixed(1)}% · 딱 5% 인상 ${(o.five * 100).toFixed(1)}%`);
}

module.exports = { forecast, signal, savingQuest, renewalOdds };

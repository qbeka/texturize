// A plain product UI card (fictional data) used by the demo and as the "UI screenshot" sample.
export const CARD_CSS = `
.uicard { box-sizing: border-box; width: 464px; background: #ffffff; border-radius: 14px; box-shadow: 0 0 0 1px rgba(22,21,20,.08), 0 1px 2px rgba(22,21,20,.05), 0 16px 40px -18px rgba(22,21,20,.25); padding: 22px 22px 18px; font-family: 'Inter Variable', system-ui, sans-serif; color: #161514; text-align: left; }
.uicard .top { display: flex; justify-content: space-between; align-items: center; font-size: 12.5px; color: #57534e; }
.uicard .pill { font-family: 'Geist Mono Variable', monospace; font-size: 10.5px; letter-spacing: .05em; text-transform: uppercase; background: #f4f3f0; border-radius: 5px; padding: 3px 6px; color: #161514; }
.uicard .num { font-size: 40px; font-weight: 600; letter-spacing: -0.03em; margin: 10px 0 2px; font-variant-numeric: tabular-nums; }
.uicard .sub { font-size: 12.5px; color: #8f8a84; }
.uicard .sub b { color: #1f7a4d; font-weight: 500; }
.uicard .bars { display: flex; align-items: flex-end; gap: 6px; height: 86px; margin: 18px 0 16px; }
.uicard .bars i { flex: 1; background: #161514; border-radius: 3px 3px 1px 1px; }
.uicard .bars i.dim { background: #e7e5e1; }
.uicard .row { display: grid; grid-template-columns: 30px 1fr auto; gap: 10px; align-items: center; height: 46px; border-top: 1px solid #efedea; font-size: 13.5px; }
.uicard .av { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; font-weight: 600; font-size: 12px; color: #fff; }
.uicard .row small { display: block; color: #8f8a84; font-size: 11.5px; }
.uicard .amt { font-variant-numeric: tabular-nums; font-weight: 500; }
.uicard .cta { margin-top: 14px; display: flex; gap: 8px; }
.uicard .cta button { flex: 1; height: 38px; border-radius: 9px; border: 1px solid #d9d6d1; background: #fff; font: 500 13.5px 'Inter Variable', system-ui; color: #161514; }
.uicard .cta button.primary { background: #161514; color: #fff; border-color: #161514; }
`;

export const CARD_HTML = `
<div class="top"><span>Card spend</span><span class="pill">Dec</span></div>
<div class="num">$48,210.32</div>
<div class="sub"><b>−12.4%</b> vs November</div>
<div class="bars" role="img" aria-label="Monthly spend">${[38, 52, 44, 70, 58, 82, 64, 90, 72, 48, 60, 76].map((v, i) => `<i class="${i > 9 ? 'dim' : ''}" style="height:${v}%"></i>`).join('')}</div>
<div class="row"><span class="av" style="background:#e3342f">PS</span><span>Paper Supply Co.<small>Office · Dec 8</small></span><span class="amt">$1,284.00</span></div>
<div class="row"><span class="av" style="background:#2f5f9e">NR</span><span>North Rail<small>Travel · Dec 7</small></span><span class="amt">$412.60</span></div>
<div class="row"><span class="av" style="background:#161514">LP</span><span>Letterpress Studio<small>Marketing · Dec 5</small></span><span class="amt">$2,950.00</span></div>
<div class="cta"><button>Details</button><button class="primary">Approve</button></div>
`;

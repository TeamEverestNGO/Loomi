function makeSvgUrl(svgContent) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgContent.trim())}`;
}

const groceryReceiptSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900" width="600" height="900" style="background:#ffffff;font-family:'Courier New',Courier,monospace;">
  <rect width="600" height="900" fill="#fafafa"/>
  <rect x="30" y="20" width="540" height="860" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.5" rx="8"/>
  
  <text x="300" y="70" font-size="20" font-weight="900" text-anchor="middle" fill="#0f172a">ORGANIC HARVEST MARKET</text>
  <text x="300" y="95" font-size="12" text-anchor="middle" fill="#64748b">Store #1042 - 742 Evergreen Terrace</text>
  <text x="300" y="115" font-size="12" text-anchor="middle" fill="#64748b">Tel: (555) 019-2834</text>
  <line x1="60" y1="135" x2="540" y2="135" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="4"/>
  
  <text x="60" y="165" font-size="12" fill="#334155">Receipt: REC-2026-9812</text>
  <text x="540" y="165" font-size="12" text-anchor="end" fill="#334155">Date: 24/11/2026 10:42 AM</text>
  <text x="60" y="185" font-size="12" fill="#334155">Cashier: Sarah M.</text>
  <text x="540" y="185" font-size="12" text-anchor="end" fill="#334155">Register: POS-04</text>
  <line x1="60" y1="205" x2="540" y2="205" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="4"/>

  <!-- Items -->
  <text x="60" y="235" font-size="13" font-weight="bold" fill="#0f172a">ORGANIC WHOLE MILK 1GAL</text>
  <text x="540" y="235" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$4.89</text>
  
  <text x="60" y="265" font-size="13" font-weight="bold" fill="#0f172a">SOURDOUGH ARTISAN BREAD</text>
  <text x="540" y="265" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$5.50</text>
  
  <text x="60" y="295" font-size="13" font-weight="bold" fill="#0f172a">HASS AVOCADOS 4-PACK</text>
  <text x="540" y="295" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$3.99</text>
  
  <text x="60" y="325" font-size="13" font-weight="bold" fill="#0f172a">WILD CAUGHT SALMON 1.2LB</text>
  <text x="540" y="325" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$18.90</text>
  
  <text x="60" y="355" font-size="13" font-weight="bold" fill="#0f172a">ORGANIC BABY SPINACH 5OZ</text>
  <text x="540" y="355" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$3.25</text>
  
  <text x="60" y="385" font-size="13" font-weight="bold" fill="#0f172a">GREEK YOGURT PLAIN 32OZ</text>
  <text x="540" y="385" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$6.49</text>
  
  <line x1="60" y1="415" x2="540" y2="415" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="4"/>
  
  <text x="60" y="445" font-size="13" fill="#64748b">SUBTOTAL (6 ITEMS)</text>
  <text x="540" y="445" font-size="13" text-anchor="end" fill="#0f172a">$43.02</text>
  
  <text x="60" y="475" font-size="13" fill="#64748b">SALES TAX (8.25%)</text>
  <text x="540" y="475" font-size="13" text-anchor="end" fill="#0f172a">$3.55</text>
  
  <text x="60" y="505" font-size="13" fill="#16a34a">STORE MEMBER REBATE</text>
  <text x="540" y="505" font-size="13" text-anchor="end" fill="#16a34a">-$2.50</text>
  
  <line x1="60" y1="525" x2="540" y2="525" stroke="#0f172a" stroke-width="1.5"/>
  <text x="60" y="560" font-size="16" font-weight="900" fill="#0f172a">TOTAL AMOUNT DUE</text>
  <text x="540" y="560" font-size="18" font-weight="900" text-anchor="end" fill="#0f172a">$44.07</text>
  <line x1="60" y1="580" x2="540" y2="580" stroke="#0f172a" stroke-width="1.5"/>

  <text x="60" y="620" font-size="12" fill="#334155">Payment Method: VISA CREDIT **** 8829</text>
  <text x="60" y="640" font-size="12" fill="#334155">Auth Code: 094821 • Ref: 9812-POS4</text>
  
  <text x="300" y="700" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">THANK YOU FOR SHOPPING ORGANIC!</text>
  <text x="300" y="720" font-size="11" text-anchor="middle" fill="#64748b">Returns accepted with original receipt within 14 days</text>
  
  <!-- Barcode -->
  <rect x="150" y="760" width="300" height="40" fill="#0f172a"/>
  <text x="300" y="820" font-size="11" text-anchor="middle" fill="#94a3b8">2026-9812-4407-8829</text>
</svg>
`;

const pharmacyBillSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900" width="600" height="900" style="background:#ffffff;font-family:system-ui,-apple-system,sans-serif;">
  <rect width="600" height="900" fill="#ffffff"/>
  <rect x="20" y="20" width="560" height="860" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5" rx="6"/>
  
  <!-- Header -->
  <rect x="20" y="20" width="560" height="12" fill="#0284c7"/>
  <text x="50" y="70" font-size="20" font-weight="800" fill="#0369a1">ST. JUDE COMMUNITY PHARMACY</text>
  <text x="50" y="92" font-size="12" fill="#64748b">12 Medical Center Blvd, Suite 100 • Tel: (555) 392-8819</text>
  <line x1="50" y1="110" x2="550" y2="110" stroke="#e2e8f0" stroke-width="1.5"/>

  <text x="50" y="140" font-size="12" fill="#475569">Patient: <strong>David K. Miller</strong></text>
  <text x="350" y="140" font-size="12" fill="#475569">DOB: 14/08/1982</text>
  <text x="50" y="162" font-size="12" fill="#475569">Prescriber: <strong>Dr. Angela Roberts, MD</strong></text>
  <text x="350" y="162" font-size="12" fill="#475569">Date: 23/11/2026</text>
  <text x="50" y="184" font-size="12" fill="#475569">Rx Number: <strong>RX-7740291</strong></text>
  <text x="350" y="184" font-size="12" fill="#475569">Insurance: BlueShield Gold</text>
  <line x1="50" y1="205" x2="550" y2="205" stroke="#e2e8f0" stroke-width="1"/>

  <!-- Medication Items -->
  <text x="50" y="235" font-size="13" font-weight="bold" fill="#0f172a">Amoxicillin 500mg Capsules #30</text>
  <text x="50" y="253" font-size="11" fill="#64748b">Take 1 capsule by mouth every 8 hours for 10 days</text>
  <text x="550" y="245" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$18.40</text>

  <text x="50" y="295" font-size="13" font-weight="bold" fill="#0f172a">Fluticasone Propionate Nasal Spray 50mcg</text>
  <text x="50" y="313" font-size="11" fill="#64748b">1 spray in each nostril once daily</text>
  <text x="550" y="305" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$24.50</text>

  <text x="50" y="355" font-size="13" font-weight="bold" fill="#0f172a">Loratadine 10mg Tablets #30</text>
  <text x="50" y="373" font-size="11" fill="#64748b">Take 1 tablet daily as needed for allergies</text>
  <text x="550" y="365" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">$12.00</text>

  <line x1="50" y1="410" x2="550" y2="410" stroke="#e2e8f0" stroke-width="1"/>

  <text x="50" y="440" font-size="13" fill="#64748b">Total Medication Charges:</text>
  <text x="550" y="440" font-size="13" text-anchor="end" fill="#0f172a">$54.90</text>

  <text x="50" y="468" font-size="13" fill="#64748b">Primary Insurance Copay Coverage:</text>
  <text x="550" y="468" font-size="13" text-anchor="end" fill="#16a34a">-$39.90</text>

  <rect x="50" y="490" width="500" height="44" rx="4" fill="#f0f9ff" stroke="#0284c7" stroke-width="1"/>
  <text x="70" y="518" font-size="14" font-weight="bold" fill="#0369a1">PATIENT CO-PAY RESPONSIBILITY:</text>
  <text x="530" y="520" font-size="17" font-weight="900" text-anchor="end" fill="#0369a1">$15.00</text>

  <text x="50" y="575" font-size="12" fill="#475569">Payment Received: $15.00 (Mastercard **** 4012)</text>
  <text x="50" y="595" font-size="12" fill="#475569">Pharmacist on Duty: Kimberly Vance, PharmD #8812</text>
  
  <text x="300" y="680" font-size="12" text-anchor="middle" fill="#64748b">Keep out of reach of children. Store in a cool dry place.</text>
</svg>
`;

export const SAMPLE_DOCUMENTS = [
  {
    id: 'sample-grocery-receipt',
    name: 'organic-harvest-receipt-9812.png',
    title: 'Grocery Supermarket Receipt',
    tag: 'Receipt (Fair Test)',
    size: '118 KB',
    url: makeSvgUrl(groceryReceiptSvg),
    reference: `ORGANIC HARVEST MARKET
Store #1042 - 742 Evergreen Terrace
Tel: (555) 019-2834
Receipt: REC-2026-9812
Date: 24/11/2026 10:42 AM
Cashier: Sarah M.
Register: POS-04

ORGANIC WHOLE MILK 1GAL $4.89
SOURDOUGH ARTISAN BREAD $5.50
HASS AVOCADOS 4-PACK $3.99
WILD CAUGHT SALMON 1.2LB $18.90
ORGANIC BABY SPINACH 5OZ $3.25
GREEK YOGURT PLAIN 32OZ $6.49

SUBTOTAL (6 ITEMS) $43.02
SALES TAX (8.25%) $3.55
STORE MEMBER REBATE -$2.50
TOTAL AMOUNT DUE $44.07

Payment Method: VISA CREDIT **** 8829
Auth Code: 094821 • Ref: 9812-POS4
THANK YOU FOR SHOPPING ORGANIC!`,
    runs: {
      chandra: {
        status: 'done',
        took: '1.2',
        text: `<div data-bbox="50 50 550 140" data-label="Header">
ORGANIC HARVEST MARKET
Store #1042 - 742 Evergreen Terrace
Tel: (555) 019-2834
</div>
<div data-bbox="50 150 550 200" data-label="Section">
Receipt: REC-2026-9812 Date: 24/11/2026 10:42 AM
Cashier: Sarah M. Register: POS-04
</div>
<div data-bbox="50 220 550 400" data-label="Table">
<table>
  <tr><td>ORGANIC WHOLE MILK 1GAL</td><td>$4.89</td></tr>
  <tr><td>SOURDOUGH ARTISAN BREAD</td><td>$5.50</td></tr>
  <tr><td>HASS AVOCADOS 4-PACK</td><td>$3.99</td></tr>
  <tr><td>WILD CAUGHT SALMON 1.2LB</td><td>$18.90</td></tr>
  <tr><td>ORGANIC BABY SPINACH 5OZ</td><td>$3.25</td></tr>
  <tr><td>GREEK YOGURT PLAIN 32OZ</td><td>$6.49</td></tr>
</table>
</div>
<div data-bbox="50 420 550 580" data-label="Table">
<table>
  <tr><td>SUBTOTAL (6 ITEMS)</td><td>$43.02</td></tr>
  <tr><td>SALES TAX (8.25%)</td><td>$3.55</td></tr>
  <tr><td>STORE MEMBER REBATE</td><td>-$2.50</td></tr>
  <tr><td>TOTAL AMOUNT DUE</td><td>$44.07</td></tr>
</table>
</div>
<div data-bbox="50 600 550 720" data-label="Footer">
Payment Method: VISA CREDIT **** 8829
Auth Code: 094821 • Ref: 9812-POS4
THANK YOU FOR SHOPPING ORGANIC!
</div>`,
      },
      dots: {
        status: 'done',
        took: '1.9',
        text: `ORGANIC HARVEST MARKET
Store #1042 - 742 Evergreen Terrace
Tel: (555) 019-2834
Receipt: REC-2026-9812
Date: 24/11/2026 10:42 AM
Cashier: Sarah M.
Register: POS-04

ORGANIC WHOLE MILK 1GAL $4.89
SOURDOUGH ARTISAN BREAD $5.50
HASS AVOCADOS 4-PACK $3.99
WILD CAUGHT SALMON 1.2LB $18.90
ORGANIC BABY SPINACH 50Z $3.25
GREEK YOGURT PLAIN 320Z $6.49

SUBTOTAL (6 ITEMS) $43.02
SALES TAX (8.25%) $3.55
STORE MEMBER REBATE -$2.50
TOTAL AMOUNT DUE $44.07

Payment Method: VISA CREDIT **** 8829
Auth Code: 094821 Ref: 9812-POS4
THANK YOU FOR SHOPPING ORGANIC!`,
      },
      qwen: {
        status: 'done',
        took: '1.6',
        text: `ORGANIC HARVEST MARKET
Store #1042 - 742 Evergreen Terrace
Tel: (555) 019-2834
Receipt: REC-2026-9812
Date: 24/11/2026 10:42 AM
Cashier: Sarah M.
Register: POS-04

ORGANIC WHOLE MILK 1GAL $4.89
SOURDOUGH ARTISAN BREAD $5.50
HASS AVOCADOS 4-PACK $3.99
WILD CAUGHT SALMON 1.2LB $18.90
ORGANIC BABY SPINACH 5OZ $3.25
GREEK YOGURT PLAIN 32OZ $6.49

SUBTOTAL (6 ITEMS) $43.02
SALES TAX (8.25%) $3.55
STORE MEMBER REBATE -$2.50
TOTAL AMOUNT DUE $44.07

Payment Method: VISA CREDIT **** 8829
Auth Code: 094821 • Ref: 9812-POS4
THANK YOU FOR SHOPPING ORGANIC!`,
      },
    },
  },
  {
    id: 'sample-pharmacy-bill',
    name: 'st-jude-rx-bill-7740.png',
    title: 'Medical Prescription & Pharmacy Bill',
    tag: 'Receipt (Fair Test)',
    size: '135 KB',
    url: makeSvgUrl(pharmacyBillSvg),
    reference: `ST. JUDE COMMUNITY PHARMACY
12 Medical Center Blvd, Suite 100 • Tel: (555) 392-8819
Patient: David K. Miller   DOB: 14/08/1982
Prescriber: Dr. Angela Roberts, MD   Date: 23/11/2026
Rx Number: RX-7740291   Insurance: BlueShield Gold

Amoxicillin 500mg Capsules #30 $18.40
Take 1 capsule by mouth every 8 hours for 10 days

Fluticasone Propionate Nasal Spray 50mcg $24.50
1 spray in each nostril once daily

Loratadine 10mg Tablets #30 $12.00
Take 1 tablet daily as needed for allergies

Total Medication Charges: $54.90
Primary Insurance Copay Coverage: -$39.90
PATIENT CO-PAY RESPONSIBILITY: $15.00

Payment Received: $15.00 (Mastercard **** 4012)
Pharmacist on Duty: Kimberly Vance, PharmD #8812`,
    runs: {
      chandra: {
        status: 'done',
        took: '1.3',
        text: `<div data-bbox="50 50 550 110" data-label="Header">
ST. JUDE COMMUNITY PHARMACY
12 Medical Center Blvd, Suite 100 • Tel: (555) 392-8819
</div>
<div data-bbox="50 120 550 200" data-label="Section">
Patient: David K. Miller DOB: 14/08/1982
Prescriber: Dr. Angela Roberts, MD Date: 23/11/2026
Rx Number: RX-7740291 Insurance: BlueShield Gold
</div>
<div data-bbox="50 220 550 390" data-label="Text">
Amoxicillin 500mg Capsules #30 $18.40
Take 1 capsule by mouth every 8 hours for 10 days

Fluticasone Propionate Nasal Spray 50mcg $24.50
1 spray in each nostril once daily

Loratadine 10mg Tablets #30 $12.00
Take 1 tablet daily as needed for allergies
</div>
<div data-bbox="50 420 550 540" data-label="Table">
<table>
  <tr><td>Total Medication Charges:</td><td>$54.90</td></tr>
  <tr><td>Primary Insurance Copay Coverage:</td><td>-$39.90</td></tr>
  <tr><td>PATIENT CO-PAY RESPONSIBILITY:</td><td>$15.00</td></tr>
</table>
</div>
<div data-bbox="50 560 550 630" data-label="Footer">
Payment Received: $15.00 (Mastercard **** 4012)
Pharmacist on Duty: Kimberly Vance, PharmD #8812
</div>`,
      },
      dots: {
        status: 'done',
        took: '2.1',
        text: `ST. JUDE COMMUNITY PHARMACY
12 Medical Center Blvd, Suite 100 Tel: (555) 392-8819
Patient: David K. Miller DOB: 14/08/1982
Prescriber: Dr. Angela Roberts, MD Date: 23/11/2026
Rx Number: RX-7740291 Insurance: BlueShield Gold

Amoxicillin 500mg Capsules #30 $18.40
Take 1 capsule by mouth every 8 hours for 10 days

Fluticasone Propionate Nasal Spray 50mcg $24.50
1 spray in each nostril once daily

Loratadine 10mg Tablets #30 $12.00
Take 1 tablet daily as needed for allergies

Total Medication Charges: $54.90
Primary Insurance Copay Coverage: -$39.90
PATIENT CO-PAY RESPONSIBILITY: $15.00

Payment Received: $15.00 (Mastercard **** 4012)
Pharmacist on Duty: Kimberly Vance, PharmD #8812`,
      },
      qwen: {
        status: 'done',
        took: '1.7',
        text: `ST. JUDE COMMUNITY PHARMACY
12 Medical Center Blvd, Suite 100 • Tel: (555) 392-8819
Patient: David K. Miller DOB: 14/08/1982
Prescriber: Dr. Angela Roberts, MD Date: 23/11/2026
Rx Number: RX-7740291 Insurance: BlueShield Gold

Amoxicillin 500mg Capsules #30 $18.40
Take 1 capsule by mouth every 8 hours for 10 days

Fluticasone Propionate Nasal Spray 50mcg $24.50
1 spray in each nostril once daily

Loratadine 10mg Tablets #30 $12.00
Take 1 tablet daily as needed for allergies

Total Medication Charges: $54.90
Primary Insurance Copay Coverage: -$39.90
PATIENT CO-PAY RESPONSIBILITY: $15.00

Payment Received: $15.00 (Mastercard **** 4012)
Pharmacist on Duty: Kimberly Vance, PharmD #8812`,
      },
    },
  },
];

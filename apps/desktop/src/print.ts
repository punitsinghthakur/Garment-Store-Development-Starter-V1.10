import { BrowserWindow } from 'electron';
import bwipjs from 'bwip-js/node';
import fs from 'node:fs';
import path from 'node:path';
import {PDF_PRINTER,formatRupees,type PrintDispatch} from '@garment/contracts';
export {PDF_PRINTER};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 72 mm printable width on 80 mm paper. The barcode carries only the record code. */
export function receiptHtml(job: PrintDispatch): string {
  if('receipt' in job)return invoiceHtml(job);
  const {sample,attempt}=job;
  const barcode = bwipjs.toSVG({ bcid: 'code128', text: sample.code, scale: 2, height: 12, includetext: true });
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>
@page { size: 80mm 110mm; margin: 0 }
body { width: 72mm; margin: 3mm 4mm; font: 12px 'Nirmala UI', 'Segoe UI', sans-serif; text-align: center }
h1 { font-size: 16px; margin: 0 0 2mm } table { width: 100%; text-align: left } td:last-child { text-align: right }
svg { width: 60mm; height: 18mm; margin-top: 3mm }
</style>
<h1>TEST RECEIPT / परीक्षण रसीद</h1><p>Not a sale / यह बिक्री नहीं है</p>
<table><tr><td>Sample / नमूना</td><td>${esc(sample.name)}</td></tr>
<tr><td>Quantity / मात्रा</td><td>${sample.quantity}</td></tr>
<tr><td>Print attempt</td><td>${attempt}</td></tr></table>${barcode}`;
}

function invoiceHtml({receipt:r,paper,copy}:Extract<PrintDispatch,{receipt:unknown}>){
  const a4=paper==='A4',narrow=paper==='58mm';
  const fmt=formatRupees;
  const items=r.lines.map(l=>`<section>
    <b>${esc(l.name)}</b> · ${esc([l.sku,l.size,l.color].filter(Boolean).join(' · '))}
    <div><span>${l.quantity} × ${fmt(l.ratePaise)}</span><strong>${fmt(l.totalPaise)}</strong></div>
    ${l.discountPaise+l.billDiscountPaise?'<small>Discount / छूट − '+fmt(l.discountPaise+l.billDiscountPaise)+'</small>':''}
  </section>`).join('');
  return `<!doctype html><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <style>
    @page{size:${a4?'A4':paper+' 200mm'};margin:${a4?'15mm':narrow?'4mm 4mm':'4mm'}}
    body{margin:0;color:#111;font:${a4?14:narrow?11:12}px/1.45 'Nirmala UI','Segoe UI',sans-serif;overflow-wrap:anywhere}
    header{text-align:center;border-bottom:1px solid;padding-bottom:2mm;break-after:avoid}
    h1{font-size:1.4em;margin:0 0 2mm}
    section,footer{break-inside:avoid;padding:2mm 0} section{border-bottom:1px dashed #888}
    div{display:flex;flex-wrap:wrap;justify-content:space-between;gap:1mm} strong{margin-left:auto}
    footer div:first-child{font-weight:bold;font-size:1.12em;margin-bottom:2mm}
  </style>
  <header><h1>${esc(r.storeName)}</h1>
  ${copy?'<b>COPY / प्रतिलिपि</b><br>':''}Non-GST receipt / रसीद<br>
  <b>${esc(r.invoiceNumber)}</b><br>${esc(new Date(r.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}))}${r.customer?'<br>Customer / ग्राहक: '+esc(r.customer.name):''}</header>
  ${items}<footer><div>Total / कुल <strong>${fmt(r.totalPaise)}</strong></div>
  ${r.payments.map(p=>`<div>${esc(p.mode.toUpperCase())} <strong>${fmt(p.amountPaise)}</strong></div>`).join('')}
  ${r.creditPaise?'<div><b>Credit / उधार</b> <strong>'+fmt(r.creditPaise)+'</strong></div>':''}
  ${r.dueDate?'<div>Due / देय तारीख <strong>'+esc(r.dueDate.split('-').reverse().join('/'))+'</strong></div>':''}
  </footer>`;
}

export async function printReceipt(job: PrintDispatch, pdfDir: string): Promise<void> {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHtml(job))}`);
    if (job.printer === PDF_PRINTER) {
      const pdf = await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
      fs.mkdirSync(pdfDir, { recursive: true });
      fs.writeFileSync(path.join(pdfDir, `${job.jobId}-${job.attempt}.pdf`), pdf,{flag:'wx'});
      return;
    }
    await new Promise<void>((resolve, reject) =>
      win.webContents.print(
        { silent: true, deviceName: job.printer, margins: { marginType: 'none' },
          ...('paper' in job?{pageSize:job.paper==='A4'?'A4' as const:{width:job.paper==='58mm'?58000:80000,height:200000}}:{}) },
        (ok, reason) => (ok ? resolve() : reject(new Error(reason || 'Printer rejected the job'))),
      ),
    );
  } finally {
    win.destroy();
  }
}

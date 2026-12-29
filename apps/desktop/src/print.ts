import { BrowserWindow } from 'electron';
import bwipjs from 'bwip-js/node';
import fs from 'node:fs';
import path from 'node:path';
import type { PrintDispatch } from '@garment/contracts';

export const PDF_PRINTER = 'Save as PDF file';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 72 mm printable width on 80 mm paper. The barcode carries only the record code. */
export function receiptHtml({ sample, attempt }: PrintDispatch): string {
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

export async function printReceipt(job: PrintDispatch, pdfDir: string): Promise<void> {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHtml(job))}`);
    if (job.printer === PDF_PRINTER) {
      const pdf = await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
      fs.mkdirSync(pdfDir, { recursive: true });
      fs.writeFileSync(path.join(pdfDir, `${job.jobId}-${job.attempt}.pdf`), pdf);
      return;
    }
    await new Promise<void>((resolve, reject) =>
      win.webContents.print(
        { silent: true, deviceName: job.printer, margins: { marginType: 'none' } },
        (ok, reason) => (ok ? resolve() : reject(new Error(reason || 'Printer rejected the job'))),
      ),
    );
  } finally {
    win.destroy();
  }
}

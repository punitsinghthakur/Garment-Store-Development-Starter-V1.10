# M00 manual acceptance tests / हाथ से होने वाली जाँच

Use dummy data only. Write the result, date and device model in the last column. Do not mark Pass without doing the test.

केवल नकली डेटा इस्तेमाल करें। जाँच किए बिना Pass न लिखें।

## A. Clean Windows PC (T01, F30)
Needs a PC or virtual machine that never had Node.js or this project.

| # | Step | Expected | Result |
|---|---|---|---|
| A1 | Disconnect the internet. Copy `GarmentStorePOC-Setup-0.0.1-x64.exe` by USB and double-click it. SmartScreen will warn because the POC is unsigned: More info → Run anyway | Installs and opens by itself | Not Run |
| A2 | Save a sample, restart the PC, open the desktop shortcut | Sample is still there, chip says Live | Not Run |
| A3 | Repeat on a 4 GB RAM PC; note seconds until Live (also in `%LOCALAPPDATA%\GarmentStorePOC\app.log`) | Time recorded | Not Run |

## B. Android phone (T15–T17, F25, F29)
**Deferred by the owner on 2026-12-29.** No APK exists yet.

Needs the APK (see `docs/PROJECT_STATUS.md`), a phone with Android 8 or newer, and PC and phone on one router.

| # | Step | Expected | Result |
|---|---|---|---|
| B1 | PC: turn on "Allow phones on this network". Allow Windows Firewall when asked. If the network is "Public" in Windows, change it to Private for your own shop router | Address and security number appear | Not Run |
| B2 | Unplug the router's internet (WAN) cable; leave Wi-Fi on | Chip stays Live | Not Run |
| B3 | PC: Connect device. Phone: Scan QR on the PC. PC: Approve | Phone shows Live | Not Run |
| B4 | Save on the phone, then on the PC | Each appears on the other within about 2 s | Not Run |
| B5 | Forget the phone, pair again by typed address and code; compare the security number | Pairs only after you confirm the number | Not Run |
| B6 | Turn phone Wi-Fi off and try to save, then turn it on | Save is disabled, then Live returns; nothing was saved in between | Not Run |
| B7 | Change the PC's IP address (router DHCP), wait 15 s | Phone reconnects without pairing | Not Run |
| B8 | PC: Remove access | Phone returns to the pairing screen | Not Run |
| B9 | Phone camera: scan the barcode on a printed receipt | Correct sample shown | Not Run |

## C. Printer (T06, T16, F14)
Needs a real receipt or A4 printer with its Windows driver. Record model, driver and paper width.

| # | Step | Expected | Result |
|---|---|---|---|
| C1 | Choose the printer, print a sample | Hindi text and barcode are clear on paper | Not Run |
| C2 | Print from the phone | Paper comes out at the PC's printer | Not Run |
| C3 | Switch the printer off, print, switch on, Try again | One sample only. Windows may report "sent" while the printer is off, because it queues jobs | Not Run |
| C4 | Scan the paper with a USB scanner in the "Scan barcode" box | Correct sample shown | Not Run |

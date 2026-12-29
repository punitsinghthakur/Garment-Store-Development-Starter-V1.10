// @zxing/library 0.23.0 points at type declarations it does not ship. Only what this project uses.
declare module '@zxing/library' {
  export enum BarcodeFormat {
    CODE_128 = 4,
    QR_CODE = 11,
  }
  export interface Result {
    getText(): string;
    getBarcodeFormat(): BarcodeFormat;
  }
  export class RGBLuminanceSource {
    constructor(luminances: Uint8ClampedArray, width: number, height: number);
  }
  export class HybridBinarizer {
    constructor(source: RGBLuminanceSource);
  }
  export class BinaryBitmap {
    constructor(binarizer: HybridBinarizer);
  }
  export class MultiFormatReader {
    setHints(hints: Map<number, unknown>): void;
    decode(image: BinaryBitmap): Result;
  }
}

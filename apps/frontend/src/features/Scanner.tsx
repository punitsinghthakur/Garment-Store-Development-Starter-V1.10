import { Alert, Box, Button } from '@mui/material';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { Icon } from '../ui';

/** Offline camera reader (barcodes and QR). Stops itself after the first result. */
export function CameraScanner({ label, onResult }: { label: string; onResult(text: string): void }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const result = useRef(onResult);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    result.current = onResult;
  });
  useEffect(() => {
    if (!open) return;
    let controls: IScannerControls | undefined;
    let done = false;
    new BrowserMultiFormatReader()
      .decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current!, (r) => {
        if (!r || done) return;
        done = true;
        controls?.stop();
        setOpen(false);
        result.current(r.getText());
      })
      .then((c) => {
        controls = c;
        if (done) c.stop();
      })
      .catch((e: Error) => {
        if (done) return;
        setError(e.message);
        setOpen(false);
      });
    return () => {
      done = true;
      controls?.stop();
    };
  }, [open]);
  return (
    <Box>
      <Button
        variant="outlined"
        startIcon={<Icon name="camera" />}
        onClick={() => {
          setError('');
          setOpen(!open);
        }}
      >
        {open ? t('stop') : label}
      </Button>
      {open && <video ref={video} style={{ display: 'block', width: '100%', maxWidth: 420, marginTop: 8 }} muted playsInline />}
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
    </Box>
  );
}

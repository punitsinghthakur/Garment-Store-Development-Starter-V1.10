import { Box } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ProductSummary } from '@garment/contracts';
import { platform } from '../platform';
import { Icon } from '../ui';

/** The product's own photo, fetched only when it scrolls into view, or a neutral placeholder. */
export function Thumb({ product, height, width = '100%' }: { product: Pick<ProductSummary, 'id' | 'photoVersion'>; height: number; width?: number | string }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const wanted = !!product.photoVersion;
  useEffect(() => {
    if (!wanted || !box.current) return;
    const watch = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); }, { rootMargin: '200px' });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [wanted]);
  const photo = useQuery({
    queryKey: ['thumb', product.id, product.photoVersion],
    enabled: wanted && seen,
    staleTime: Infinity,
    queryFn: () => platform.request('GET', `/products/${product.id}/photo`) as Promise<{ photo: string }>,
  });
  return (
    <Box ref={box} sx={{ width, height, flexShrink: 0, borderRadius: '8px', overflow: 'hidden', bgcolor: 'action.hover', color: 'text.secondary', display: 'grid', placeItems: 'center' }}>
      {wanted && photo.data?.photo
        ? <img src={photo.data.photo} alt="" data-testid="thumb" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        : <Icon name="products" sx={{ fontSize: Math.min(40, height * 0.55), opacity: 0.55 }} />}
    </Box>
  );
}

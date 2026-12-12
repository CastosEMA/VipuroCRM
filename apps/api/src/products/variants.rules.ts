import { BadRequestException } from '@nestjs/common';

export type Options = Record<string, string>;

/** Every variant needs a value on every axis, and no two variants may be the same. */
export function checkVariants(axes: string[], variants: { label: string; options: Options }[]): Options[] {
  if (new Set(axes.map(key)).size !== axes.length) throw new BadRequestException('Назви ознак повторюються');
  const seen = new Map<string, string>();
  return variants.map(({ label, options }) => {
    const clean: Options = {};
    for (const axis of axes) {
      const value = options[axis]?.trim();
      if (!value) throw new BadRequestException(`Вкажіть «${axis}» для «${label}»`);
      clean[axis] = value;
    }
    const id = JSON.stringify(axes.map((a) => key(clean[a]!)));
    const twin = seen.get(id);
    if (twin !== undefined) throw new BadRequestException(`«${twin}» і «${label}» мають однакові ознаки`);
    seen.set(id, label);
    return clean;
  });
}

const key = (s: string) => s.trim().toLowerCase();

export const variantName = (group: string, axes: string[], options: Options) => `${group} ${axes.map((a) => options[a]).join(' ')}`.slice(0, 300);

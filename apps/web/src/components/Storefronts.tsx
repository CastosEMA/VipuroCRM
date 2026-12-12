import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, ExternalLink, ImageOff } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { fmtDate } from '../lib/format';
import type { ContentIssue, ProductDetail, Storefront } from '../lib/types';
import { MarketplaceBadge, useToast } from './ui';

const LOCKED: Record<string, string> = {
  name: 'назву', name_ua: 'назву', name_ru: 'назву', description: 'опис', description_ua: 'опис', description_ru: 'опис', pictures: 'фото', photo: 'фото', photos: 'фото',
  params: 'характеристики', article: 'артикул', producer: 'бренд', series: 'серію', category: 'категорію',
};

function issueText(issue: ContentIssue, s: Storefront): string {
  switch (issue) {
    case 'NO_TITLE_UK': return 'Немає назви українською';
    case 'NO_DESCRIPTION_UK': return 'Немає опису українською';
    case 'TITLE_TOO_LONG': return `Назва довша за ${s.limits.title} символів`;
    case 'NO_IMAGES': return 'Немає фото';
    case 'TOO_MANY_IMAGES': return `Фото більше за ${s.limits.images}`;
    case 'NO_KEYWORDS': return 'Немає пошукових запитів';
  }
}

/** The same product as buyers see it on each marketplace. Read-only. */
export function Storefronts({ product: p, canEdit }: { product: ProductDetail; canEdit: boolean }) {
  return (
    <div className="card mb-5">
      <div className="border-b border-slate-100 px-5 py-3"><div className="font-medium">Як товар виглядає на маркетплейсах</div><div className="text-xs text-slate-500">Тексти й фото, які зараз бачить покупець. Змінювати їх поки треба в кабінеті маркетплейсу.</div></div>
      <div className="grid gap-px bg-slate-100 md:grid-cols-2 xl:grid-cols-3">
        <Column head={<span className="text-sm font-semibold">Каталог CRM</span>} title={p.name} description={p.description} images={p.imageUrl ? [p.imageUrl] : []} />
        {p.storefronts.map((s) => <StorefrontColumn key={s.listingId} storefront={s} canEdit={canEdit} />)}
      </div>
    </div>
  );
}

function StorefrontColumn({ storefront: s, canEdit }: { storefront: Storefront; canEdit: boolean }) {
  const [lang, setLang] = useState<'uk' | 'ru'>(() => (s.content && !s.content.titleUk && s.content.titleRu ? 'ru' : 'uk'));
  const c = s.content;
  const head = (
    <div className="flex items-center gap-2">
      <MarketplaceBadge marketplace={s.shop.marketplace} name={s.shop.name} />
      {s.url && <a href={s.url} target="_blank" rel="noreferrer" aria-label="Відкрити на маркетплейсі" className="text-slate-400 hover:text-brand-700"><ExternalLink className="size-3.5" /></a>}
      {c && (c.titleRu || c.descriptionRu) && (
        <div className="ml-auto flex rounded-md border border-slate-200 p-0.5 text-xs" role="group" aria-label="Мова опису">
          {(['uk', 'ru'] as const).map((l) => <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)} className={clsx('rounded px-2 py-0.5', lang === l ? 'bg-slate-100 font-medium' : 'text-slate-500')}>{l === 'uk' ? 'УКР' : 'РУС'}</button>)}
        </div>
      )}
    </div>
  );
  if (!c) return <div className="bg-white p-5">{head}<div className="mt-2 font-medium">{s.title}</div><p className="mt-2 text-sm text-slate-500">Опис і фото з'являться після наступної синхронізації товарів.</p></div>;
  const locked = [...new Set(c.lockedFields.map((f) => LOCKED[f] ?? f))];
  return (
    <Column
      head={head}
      title={lang === 'uk' ? c.titleUk : c.titleRu}
      titleLimit={s.limits.title}
      description={lang === 'uk' ? c.descriptionUk : c.descriptionRu}
      images={c.images}
      issues={c.issues.map((i) => issueText(i, s))}
    >
      {c.category && <Row label="Категорія">{c.category}</Row>}
      {c.keywords && <Row label="Пошукові запити">{c.keywords}</Row>}
      {s.canLoadAttributes && <Attributes storefront={s} canEdit={canEdit} />}
      {locked.length > 0 && <p className="text-xs text-slate-500">Маркетплейс не дає змінювати: {locked.join(', ')}.</p>}
    </Column>
  );
}

function Column({ head, title, titleLimit, description, images, issues = [], children }: { head: ReactNode; title: string | null; titleLimit?: number | null; description: string | null; images: string[]; issues?: string[]; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const long = (description?.length ?? 0) > 320 || (description?.split('\n').length ?? 0) > 8;
  return (
    <div className="min-w-0 space-y-3 bg-white p-5">
      {head}
      <div>
        <div className={clsx('font-medium break-words', !title && 'text-slate-400')}>{title ?? 'Немає назви цією мовою'}</div>
        {title && <div className="text-xs text-slate-500 tabular">{title.length}{titleLimit ? ` з ${titleLimit}` : ''} символів</div>}
      </div>
      {issues.length > 0 && <ul className="space-y-1 text-xs text-amber-700">{issues.map((i) => <li key={i} className="flex gap-1.5"><AlertTriangle className="size-3.5 shrink-0" />{i}</li>)}</ul>}
      <Photos urls={images} />
      {description ? (
        <div>
          <p className={clsx('text-sm break-words whitespace-pre-line text-slate-700', long && !open && 'line-clamp-8')}>{description}</p>
          {long && <button className="mt-1 text-xs text-brand-700 hover:underline" onClick={() => setOpen(!open)}>{open ? 'Згорнути' : 'Показати весь опис'}</button>}
        </div>
      ) : <p className="text-sm text-slate-400">Опису немає</p>}
      {children}
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="text-sm break-words"><div className="text-xs text-slate-500">{label}</div>{children}</div>;

function Photos({ urls }: { urls: string[] }) {
  if (!urls.length) return <div className="flex items-center gap-1.5 text-sm text-slate-400"><ImageOff className="size-4" /> Фото немає</div>;
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {urls.slice(0, 6).map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer" className="size-14 overflow-hidden rounded-md border border-slate-200 bg-slate-50"><img src={u} alt={`Фото ${i + 1}`} loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain" /></a>)}
        {urls.length > 6 && <span className="grid size-14 place-items-center rounded-md bg-slate-50 text-xs text-slate-500">+{urls.length - 6}</span>}
      </div>
      <div className="mt-1 text-xs text-slate-500">{urls.length} фото</div>
    </div>
  );
}

function Attributes({ storefront: s, canEdit }: { storefront: Storefront; canEdit: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const load = useMutation({
    mutationFn: () => api(`/listings/${s.listingId}/attributes`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['products'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const list = s.content?.attributes;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-slate-500">Характеристики{s.content?.attributesAt && ` · ${fmtDate(s.content.attributesAt)}`}</span>
        {canEdit && <button className="text-xs text-brand-700 hover:underline disabled:opacity-50" disabled={load.isPending} onClick={() => load.mutate()}>{load.isPending ? 'Завантажую…' : list ? 'Оновити' : 'Завантажити'}</button>}
      </div>
      {list && (list.length ? (
        <dl className="mt-1 divide-y divide-slate-100 text-sm">
          {list.map((a) => <div key={a.id} className="flex justify-between gap-3 py-1"><dt className="text-slate-500">{a.title}</dt><dd className="min-w-0 text-right break-words">{a.value}{a.unit && ` ${a.unit}`}</dd></div>)}
        </dl>
      ) : <p className="mt-1 text-sm text-slate-400">Не заповнені</p>)}
    </div>
  );
}

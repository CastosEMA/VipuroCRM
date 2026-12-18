import { Link } from 'react-router';
import { fmtMoney } from '../lib/format';
import { Hint } from './Hint';

export interface LossesData {
  notCollected: { count: number; received: number; goods: number; delivery: number; guessed: number; unknown: number };
  canceled: { count: number; byBuyer: number; goods: number };
  commission: { amount: number; estimated: number };
  belowCost: { count: number; amount: number; checked: number } | null;
  idle: { days: number; count: number; units: number; value: number; withoutCost: number };
  costsMissing: boolean;
}

const pct = (part: number, whole: number) => `${whole ? Math.round((part / whole) * 100) : 0}%`;
/** 1 посилка, 2 посилки, 5 посилок */
const plural = (n: number, [one, few, many]: [string, string, string]) => {
  const d = n % 10;
  const t = n % 100;
  return `${n} ${d === 1 && t !== 11 ? one : d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many}`;
};

/** What a period cost the seller besides the goods: one line each, the details in the hint. */
export function Losses({ data, revenue, label }: { data: LossesData; revenue: number; label: string }) {
  const { notCollected: nc, commission, belowCost, idle } = data;
  const total = nc.delivery + commission.amount + (belowCost?.amount ?? 0);
  const sent = nc.count + nc.received;
  const ncKnown = nc.delivery > 0 || !nc.unknown;

  return (
    <div className="card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-slate-100 px-5 py-3">
        <div className="font-medium">Куди зникли гроші {label}</div>
        <div className="text-sm text-slate-500">
          <b className="text-base text-slate-900 tabular">{fmtMoney(total, true)}</b>
          {revenue > 0 && <> · {pct(total, revenue)} виручки</>}
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        <Row
          title="Невикупи"
          fact={nc.count ? `${plural(nc.count, ['посилка', 'посилки', 'посилок'])}${sent ? `, ${pct(nc.count, sent)}` : ''}` : 'усі забрали'}
          hint={`Посилки, які не забрали: доставка туди й назад. Товар на ${fmtMoney(nc.goods, true)} повертається.${nc.guessed ? ` Для ${nc.guessed} ціну доставки взято звичайну.` : ''}${nc.unknown ? ` Для ${nc.unknown} ціна ще невідома.` : ''} Сумнівним покупцям пропонуйте передоплату.`}
          amount={ncKnown ? nc.delivery : null}
        />
        <Row
          title="Комісії"
          fact={revenue ? `${pct(commission.amount, revenue)} виручки` : ''}
          hint={commission.estimated > 0 ? `Скільки взяли маркетплейси. Комісія Rozetka (${fmtMoney(commission.estimated, true)}) порахована приблизно, за відсотком з оголошень.` : 'Скільки взяли маркетплейси з проданого.'}
          amount={commission.amount}
        />
        {belowCost ? (
          <Row
            title="Продажі в мінус"
            fact={belowCost.count ? plural(belowCost.count, ['замовлення', 'замовлення', 'замовлень']) : 'немає'}
            hint={`Продано дешевше, ніж товар коштує вам разом з комісією. Перевірено ${belowCost.checked} замовлень із собівартістю.`}
            amount={belowCost.amount}
            link={belowCost.count > 0 ? { to: '/pricing', text: 'Ціни' } : undefined}
          />
        ) : (
          <Row title="Продажі в мінус" fact="невідомо" hint="Впишіть собівартість товарів і прив’яжіть до них оголошення, тоді CRM порахує." amount={null} link={{ to: '/products', text: 'Вписати собівартість' }} />
        )}
        {idle.count > 0 && (
          <Row
            title="Товар лежить"
            fact={`${plural(idle.count, ['товар', 'товари', 'товарів'])}, ${idle.days}+ днів`}
            hint={`Гроші заморожені, а не втрачені: ${idle.units} шт. не продавались ${idle.days} днів.${idle.withoutCost ? ` ${idle.withoutCost} без собівартості в суму не ввійшли.` : ''} Зробіть знижку, щоб гроші не стояли.`}
            amount={idle.value}
            muted
          />
        )}
      </div>
    </div>
  );
}

function Row({ title, fact, hint, amount, link, muted }: { title: string; fact: string; hint: string; amount: number | null; link?: { to: string; text: string }; muted?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-5 py-2.5 text-sm">
      <Hint text={hint} dot className="min-w-0 flex-1">
        <span className="font-medium">{title}</span>
        {fact && <span className="ml-1.5 text-slate-500">· {fact}</span>}
      </Hint>
      {link && <Link to={link.to} className="shrink-0 text-brand-700 hover:underline">{link.text}</Link>}
      {(amount !== null || !link) && <div className={`shrink-0 text-right font-semibold tabular ${muted ? 'text-slate-500' : ''}`}>{amount === null ? '—' : fmtMoney(amount, true)}</div>}
    </div>
  );
}

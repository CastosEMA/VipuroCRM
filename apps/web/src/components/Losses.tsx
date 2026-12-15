import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { fmtMoney } from '../lib/format';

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

/** What a period cost the seller besides the goods, each with what to do about it. */
export function Losses({ data, revenue, label }: { data: LossesData; revenue: number; label: string }) {
  const { notCollected: nc, commission, belowCost, idle, canceled } = data;
  const total = nc.delivery + commission.amount + (belowCost?.amount ?? 0);
  const sent = nc.count + nc.received;

  return (
    <div className="card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-slate-100 px-5 py-3">
        <div className="font-medium">Куди зникли гроші {label}</div>
        <div className="text-sm text-slate-500">
          Втрачено <b className="text-base text-slate-900 tabular">{fmtMoney(total, true)}</b>
          {revenue > 0 && <> · {pct(total, revenue)} виручки</>}
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        <Item
          title="Невикупи"
          amount={nc.delivery || !nc.unknown ? nc.delivery : null}
          sub={nc.delivery || !nc.unknown ? 'доставка туди й назад' : 'ціна доставки ще невідома'}
          text={nc.count
            ? <>{plural(nc.count, ['посилку', 'посилки', 'посилок'])} не забрали{sent ? ` (${pct(nc.count, sent)} відправлених)` : ''}. Товар на {fmtMoney(nc.goods, true)} їде назад.{nc.guessed > 0 && ` Для ${plural(nc.guessed, ['посилки', 'посилок', 'посилок'])} ціну доставки взято звичайну, приблизно.`}{nc.unknown > 0 && ` Ціну доставки ще ${plural(nc.unknown, ['посилки', 'посилок', 'посилок'])} поки не знаємо.`}</>
            : 'Усі відправлені посилки забрали.'}
          advice={nc.count > 0 && 'Сумнівним покупцям пропонуйте передоплату. CRM попереджає про них прямо в замовленні.'}
        />
        <Item
          title="Комісії маркетплейсів"
          amount={commission.amount}
          sub={revenue ? `${pct(commission.amount, revenue)} виручки` : undefined}
          text={commission.estimated > 0 ? `Rozetka не каже комісію в замовленні, тому її частина, ${fmtMoney(commission.estimated, true)}, порахована за відсотком з оголошень.` : 'Скільки маркетплейси взяли з проданого.'}
        />
        {belowCost ? (
          <Item
            title="Продажі в мінус"
            amount={belowCost.amount}
            text={belowCost.count
              ? `${plural(belowCost.count, ['замовлення', 'замовлення', 'замовлень'])} з ${belowCost.checked} продано дешевше, ніж товар коштує вам разом з комісією.`
              : `Жодне з ${belowCost.checked} замовлень, де відома собівартість, не пішло в мінус.`}
            advice={belowCost.count > 0 && <Link to="/pricing" className="text-brand-700 hover:underline">Перевірити ціни</Link>}
          />
        ) : (
          <Hint>Щоб CRM показала продажі в мінус, впишіть собівартість товарів і прив’яжіть до них оголошення маркетплейсів. <Link to="/products" className="text-brand-700 hover:underline">Товари</Link></Hint>
        )}
        {idle.count > 0 && (
          <Item
            title="Товар, що лежить"
            amount={idle.value}
            sub="заморожено, не втрачено"
            text={`${plural(idle.count, ['товар', 'товари', 'товарів'])}, ${idle.units} шт., не продавались ${idle.days} днів.${idle.withoutCost ? ` У ${idle.withoutCost} з них немає собівартості, у суму вони не ввійшли.` : ''}`}
            advice={<>Зробіть знижку або акцію, щоб гроші не стояли на складі. <Link to="/products" className="text-brand-700 hover:underline">Товари</Link></>}
          />
        )}
        {canceled.count > 0 && (
          <Hint>
            Ще {plural(canceled.count, ['замовлення', 'замовлення', 'замовлень'])} на {fmtMoney(canceled.goods, true)} скасовано{canceled.byBuyer > 0 && `, з них покупці скасували ${canceled.byBuyer}`}. Грошей це не забрало, але й не принесло.
          </Hint>
        )}
      </div>
    </div>
  );
}

function Item({ title, amount, sub, text, advice }: { title: string; amount: number | null; sub?: string; text: ReactNode; advice?: ReactNode }) {
  return (
    <div className="flex gap-4 px-5 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{title}</div>
        <div className="mt-0.5 text-sm text-slate-600">{text}</div>
        {advice && <div className="mt-1 text-sm text-slate-900">{advice}</div>}
      </div>
      <div className="max-w-28 shrink-0 text-right sm:max-w-48">
        <div className="text-lg font-semibold tabular">{amount === null ? '—' : fmtMoney(amount, true)}</div>
        {sub && <div className="text-xs text-slate-500">{sub}</div>}
      </div>
    </div>
  );
}

const Hint = ({ children }: { children: ReactNode }) => <div className="px-5 py-3 text-sm text-slate-500">{children}</div>;

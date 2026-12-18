/** Opens the seller's own messenger on the buyer's number. Only links: nothing is sent by the CRM. */
export function Messengers({ phone }: { phone: string | null | undefined }) {
  const number = international(phone);
  if (!number) return null;
  const links = [
    { name: 'Viber', href: `viber://chat?number=%2B${number}` },
    { name: 'Telegram', href: `https://t.me/+${number}` },
    { name: 'WhatsApp', href: `https://wa.me/${number}` },
  ];
  return (
    <div className="flex flex-wrap gap-2">
      {links.map((l) => (
        // Viber opens its app from the same tab; the web ones must not replace the CRM.
        <a key={l.name} className="btn-secondary" href={l.href} title={`Написати у ${l.name}: +${number}`} {...(l.href.startsWith('https') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
          {l.name}
        </a>
      ))}
    </div>
  );
}

/** "067 123-45-67" and "+380671234567" -> "380671234567"; null if it is not a full number. */
function international(phone: string | null | undefined) {
  let d = (phone ?? '').replace(/\D/g, '');
  if (d.length === 10 && d.startsWith('0')) d = `38${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

import React, { useEffect, useState } from 'react';

export default function AuctionCountdown({ room, serverTimeOffsetMs = 0, getSecondsLeft }) {
  const [now, setNow] = useState(() => Date.now() + serverTimeOffsetMs);

  useEffect(() => {
    setNow(Date.now() + serverTimeOffsetMs);
    const timer = window.setInterval(() => setNow(Date.now() + serverTimeOffsetMs), 1000);
    return () => window.clearInterval(timer);
  }, [serverTimeOffsetMs]);

  const secondsLeft = Math.max(0, Number(getSecondsLeft?.(room, now) ?? 0));
  return <strong className={secondsLeft <= 5 ? 'auction-countdown urgent' : 'auction-countdown'}>{secondsLeft}<small>초</small></strong>;
}

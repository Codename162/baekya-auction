export function isNewAuctionHistoryInsert(payload, selectedRoomId) {
  return Boolean(
    selectedRoomId &&
    payload?.eventType === 'INSERT' &&
    payload?.new?.id != null &&
    payload?.new?.room_id === selectedRoomId
  );
}

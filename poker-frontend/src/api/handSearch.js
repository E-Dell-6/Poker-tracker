import { requestJson } from "./http";

export async function searchHands({ gameType, result, filter, position, holeCards, suited, board, stakes, starred, handClass, limit }) {
  const params = new URLSearchParams();
  if (gameType) params.set("gameType", gameType);
  if (result) params.set("result", result);
  if (filter) params.set("filter", filter);
  if (position) params.set("position", position);
  if (holeCards) params.set("holeCards", holeCards);
  if (suited) params.set("suited", suited);
  if (board) params.set("board", board);
  if (stakes) params.set("stakes", stakes);
  if (starred) params.set("starred", "true");
  if (handClass) params.set("handClass", handClass);
  if (limit) params.set("limit", limit);

  const data = await requestJson(`/api/hands/search?${params.toString()}`, {}, "Search failed");
  return Array.isArray(data.hands) ? data.hands : [];
}

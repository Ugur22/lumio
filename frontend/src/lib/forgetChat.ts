import { useCharacterPicks } from "../store/characterPicks";
import { useStream } from "../store/stream";

export function forgetChat(key: string) {
  useStream.getState().drop(key);
  useCharacterPicks.getState().dropChat(key);
}

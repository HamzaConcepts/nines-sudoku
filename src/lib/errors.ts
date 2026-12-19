/** Turn a named error raised by a database function into words for the player. */
const MESSAGES: Record<string, string> = {
  username_invalid: "Use 3 to 20 letters, numbers or underscores.",
  username_taken: "That username is taken.",
  username_recently_changed: "You can change your username once every 30 days.",
  player_not_found: "No player has that username.",
  cannot_add_self: "That is you.",
  already_friends: "You are already friends.",
  not_friends: "You can only invite friends.",
  request_closed: "That request has closed.",
  request_not_found: "That request is no longer available.",
  versus_needs_one_friend: "Versus is for exactly one friend.",
  coop_needs_1_to_3_friends: "Pick one to three friends for co-op.",
  puzzle_library_empty: "The puzzle library is empty. Run the puzzle migration.",
  not_signed_in: "Please sign in again.",
  nobody_joined: "Nobody has joined yet.",
  no_pauses_left: "You have used all three pauses.",
  finish_your_match: "Finish or leave the match you're in first.",
  difficulty_invalid: "Pick a level.",
  match_not_playing: "This match has ended.",
};
export function errorText(e: { message?: string } | null | undefined): string {
  if (!e?.message) return "Something went wrong. Try again.";
  return MESSAGES[e.message] ?? e.message;
}

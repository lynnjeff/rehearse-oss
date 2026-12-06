/**
 * Collects the realtime API's transcripts for each answer. One answer can span
 * several speech items (he pauses, the server cuts a new item), and the final
 * transcript for an item can arrive after the interviewer has started talking.
 */
export class LiveTranscripts {
  private texts = new Map<string, string>();
  private owner = new Map<string, number | "current">();
  private current: string[] = [];
  private closed = new Map<number, string[]>();
  /** While the interviewer replies, words for unknown items belong to the answer that just closed. */
  private lateTarget: number | null = null;

  /**
   * Note an item before its words arrive (from the server's speech events), so its words
   * still find this answer if they land after it closed.
   */
  claim(itemId: string) {
    if (this.owner.has(itemId)) return;
    this.owner.set(itemId, "current");
    this.current.push(itemId);
  }

  /** The interviewer started replying after answer `index`: late words with no known item go there. */
  holdForLate(index: number) {
    this.lateTarget = index;
  }

  /** The interviewer finished, or he started a new answer: stop sending stray words back. */
  endLate() {
    this.lateTarget = null;
  }

  /** Record text for an item. Returns the closed answer index it belongs to, or null if it's the open answer. */
  update(itemId: string, text: string): number | null {
    let owner = this.owner.get(itemId);
    if (owner === undefined && this.lateTarget != null) {
      owner = this.lateTarget;
      this.owner.set(itemId, owner);
      this.closed.set(owner, [...(this.closed.get(owner) ?? []), itemId]);
    }
    if (owner === undefined) {
      owner = "current";
      this.owner.set(itemId, owner);
      this.current.push(itemId);
    }
    this.texts.set(itemId, text);
    return owner === "current" ? null : owner;
  }

  currentText(): string {
    return this.join(this.current);
  }

  textFor(index: number): string {
    return this.join(this.closed.get(index) ?? []);
  }

  /** Close the open answer as answer `index` and start a fresh one. */
  close(index: number): string {
    const ids = this.current;
    for (const id of ids) this.owner.set(id, index);
    this.closed.set(index, ids);
    this.current = [];
    return this.join(ids);
  }

  /** Drop anything heard before the candidate started this answer. */
  resetCurrent() {
    this.lateTarget = null;
    for (const id of this.current) {
      this.owner.delete(id);
      this.texts.delete(id);
    }
    this.current = [];
  }

  private join(ids: string[]): string {
    return ids
      .map((id) => (this.texts.get(id) ?? "").trim())
      .filter(Boolean)
      .join(" ");
  }
}

import { _decorator, Component, Director, director } from 'cc';
import { OpenGameComponent } from '../runtime/OpenGameComponent';
import type { Result } from '../runtime/types';
const { ccclass, property } = _decorator;

/** Copy alongside the installed scripts and change imports to ./OpenGameComponent
 * and ./types. Assign platform in the Inspector. No UI assets required. */
@ccclass('OpenGameExample')
export class OpenGameExample extends Component {
  @property(OpenGameComponent) platform: OpenGameComponent | null = null;
  private destroyed = false;

  async start(): Promise<void> {
    if (!this.platform) return;
    const result = await this.platform.services.init();
    if (this.destroyed) return;
    if (!result.ok) { this.report(result); return; }
    // In a real game, register this only after its assets and scene are playable.
    director.once(Director.EVENT_AFTER_DRAW, this.reportPlayable, this);
  }
  private reportPlayable(): void { this.platform?.reportPlayable(); }
  private report(result: Result<unknown>): void {
    if (!this.destroyed) this.node.emit('opengame-result', result);
  }
  async submitScore(score: number): Promise<void> {
    if (!this.platform) return;
    const result = await this.platform.services.submit('score', score);
    this.report(result);
  }
  /** Call from a click or key handler: sign-in needs the browser's activation. */
  signIn(): void {
    void this.platform?.services.signIn().then(result => this.report(result));
  }
  update(): void {
    if (this.platform?.services.state.paused) return;
    // Advance this game's simulation here. Handle host mute in its audio owner.
  }
  onDestroy(): void {
    this.destroyed = true;
    director.off(Director.EVENT_AFTER_DRAW, this.reportPlayable, this);
  }
}

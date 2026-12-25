## CGP-DS-D-017: personal message bubble geometry (2026-10-25, owner decision)

- Identity mark: not rendered in the personal chat. The later personal-chat polish removed boxed assistant icons on purpose; DES-CGP-DS-22's 18px mark is adapted away. The test asserts no `.hps-assistant-mark` node and no 18px square node or pseudo-element in an assistant message.
- Bubble background: keep the host token (`--vscode-list-inactiveSelectionBackground`, as shipped) instead of the text colour at 6-8%. It follows the learner's VS Code theme and the host-theme-mapping contract. The test asserts the computed background equals the mapped host colour in Dark+ and Light+ and that the text keeps at least 4.5:1 on it.
- Radius: keep the shipped `18px 18px 6px 18px` (tail corner at bottom right). The test asserts the four computed radii.
- Kept as shipped: prose 40em, user bubble max-width 85% including padding (border-box).


### Amendment 2026-12-10: glass redesign (#4675, approved by Jay)

- With glass on (`--hp-glass: on`, Dark+/Light+), the personal user bubble is brand lime `#D5F279` under the lime gradient with ink `#18231C`; the ink keeps at least 4.5:1 on the base and on every gradient stop. The assistant message is a glass card (1px low-alpha edge, translucent gradient fill, blur, no shadow) instead of unboxed prose.
- With glass off (high contrast, forced colors, prefers-reduced-transparency), the bubble background stays the host token above and the assistant stays unboxed.
- Identity mark (none), radii `18px 18px 6px 18px`, prose 40em and the 85% border-box width are unchanged in both modes.
- `test/prose-bubble-geometry.smoke.mjs` asserts both modes (glass off via emulated prefers-reduced-transparency).

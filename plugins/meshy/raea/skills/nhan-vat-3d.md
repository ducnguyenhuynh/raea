# 3D characters

A space may have characters somebody designed, in its `characters` folder. Before you build anyone out of spheres and cones, read `../characters/characters.md` from the project: it lists who's there, the file each is, and the clips it plays by name. If somebody the film needs is there, use that one, and don't draw another in their place.

**First see that it has the moves the script needs**, before you build any scene. Go through the lines and put down what the character does in each: standing while others talk, talking, greeting, cheering. Most films need three to six. Compare that with the clips it has. What's missing is made by asking, once, with everything in the one question:

```
raea ask "Nhân vật quac cần thêm cử động" --why "Big Wave Hello: câu 1, chào người xem
Cheer with Both Hands Up: câu 12, reo lên khi tìm ra" --pick "Dùng cử động đang có"
```

- The question is those exact words, with the character's id, which is its file's name without `.glb`. Something reads it, so change nothing else in it.
- `--why` has a line for each move: its name exactly as in `../characters/moves-biped.md` (or `moves-quadruped.md`), a colon, then in the script's language which line it's for and what it's doing there. Find names with `grep -i wave ../characters/moves-biped.md`.
- Each one costs money. Ask only for what the script can't do without, never two that look alike, ten at most, and never for one it has already. If nothing is missing, don't ask.
- Then end there, as with any `raea ask`. When you're started again, read `characters.md` once more: the new clips are in it, or the answer says to do with what there is.

In a scene:

- `import quac from "../characters/quac.glb"`, then `<model src={quac} play="..." position={[0, 0, 0]} scale={1} />`. `play` is a clip's name exactly as it's listed. Leave it out for one that's still.
- A clip starts over when it ends. To hold one moment, or run it at another speed, say which second of it is shown with `at`.
- How big one comes out isn't certain until it's seen. Draw one frame first, and set `scale` so it stands right beside what's around it, with its feet on the ground.
- They're lit like anything in the scene: a `<hemisphereLight>`, a `<directionalLight castShadow>` and a floor with `receiveShadow` are the least it needs. `rays: true` beside `width` makes skin and cloth look real, but it's slow: try one frame.
- One with bones listed in `characters.md` can be moved by you, with nothing asked for: pointing at something, folding its arms, turning its head. Take the model with `ref={(m) => (quac = m)}`, find a bone with `quac.getObjectByName("mixamorigRightForeArm")`, keep its `quaternion` as it was before anything played, and set it anew each frame from that. Play no clip meanwhile, as a clip sets every bone itself. Draw a frame of each pose and look: which way a bone turns differs from one to the next.
- The mouth doesn't move, as there are no bones in the face. For somebody who's talking, use a clip that gestures, and cut between shots.

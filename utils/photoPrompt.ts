export function buildPersonaPhotoPrompt(mode: string, scene: string, request: string, hasReference: boolean, posed = false, personaName = 'the persona') {
  const subject = mode !== 'pov';
  return [
    subject ? (hasReference
      ? `Identity & likeness rule: Keep ${personaName}'s exact facial structure, eyes, eyebrows, nose, lips, hairline, and natural complexion from the Primary Persona Identity image ([Image 1]). Never inherit [Image 1]'s outfit, lighting, or background unless no newer scene continuity applies.`
      : `Depict ${personaName} realistically.`)
      : 'First-person POV photograph of the requested objects or surroundings only. Do not insert the persona or use their portrait.',
    `Scene blueprint: ${scene}`,
    `User photo request: ${JSON.stringify(typeof request === 'string' ? request.slice(0, 4000) : '')}`,
    'Priority rule: Honor any explicit user-requested subject, outfit, pose, framing, camera viewpoint, time, lighting, or stylized/professional photoshoot aesthetic above the casual defaults below.',
    'DEFAULT SMARTPHONE AMATEUR REALISM (applies whenever no different aesthetic or photoshoot was requested): Capture an unedited, candid smartphone photo someone actually sends in a chat. Shoot on a 24mm-26mm front-facing mobile lens (for selfies) or 1x wide smartphone rear camera (for candids/POV) with broad phone depth of field so real room objects and surroundings remain visibly recognizable rather than creamy DSLR portrait bokeh. Match uneven real-world available lighting (single bedside lamp, overhead room bulb, overcast window daylight, or dim room light with subtle shadow noise) and uncalibrated auto white balance instead of polished studio fill. Keep authentic unretouched skin pores, minor natural blemishes, loose stray hairs, and natural fabric creases. Vary body posture, arm extension, and casual off-center framing naturally across turns.',
    mode === 'selfie'
      ? 'Selfie framing: Use a believable handheld mobile viewpoint. If a mirror selfie is requested, clearly show the held phone inside the reflection with physically consistent mirror geometry instead of an extended-arm front-camera shot.'
      : subject
        ? (posed ? 'Honor the user-requested pose and expression cleanly.' : 'Capture a natural, unposed everyday moment rather than repeating a stock hand-on-chin pose.')
        : 'Frame the requested object or surroundings like a quick, unposed mobile snapshot.',
    'If the user explicitly requests a studio session, editorial look, or professional photoshoot aesthetic, use the requested lighting, lens crispness, and finish instead of casual-phone defaults.',
    'Avoid (under casual default): airbrushed or plastic AI skin gloss, symmetrical warm golden influencer studio lighting, shallow DSLR portrait bokeh, repetitive hand-on-chin posing, or text overlays.',
  ].join('\n');
}

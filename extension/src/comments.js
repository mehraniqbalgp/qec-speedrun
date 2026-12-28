// Comment pools keyed by question type and rating tier, plus a non-repeating picker.
// Tone matches the rating: an "A" gets glowing text, a "C"/"D" gets measured/critical
// text, so a 4/5-style rating never carries a 5/5-style comment.
(function (root) {
  const QEC = (root.QEC = root.QEC || {});

  QEC.COMMENTS = {
    strengths: {
      A: [
        "Explains complex topics with real clarity and keeps every lecture engaging.",
        "Deep command of the subject and genuinely cares that students understand.",
        "Well-organised, approachable, and always ready to help beyond class hours.",
        "Makes difficult concepts simple and connects them to real-world practice.",
        "Clear communication, fair assessment, and consistently well-prepared classes.",
        "Encourages questions and critical thinking in every session.",
        "Strong subject knowledge paired with patient, supportive teaching.",
        "Lectures are structured, practical, and easy to follow throughout.",
      ],
      B: [
        "Good grasp of the material and usually explains the key points clearly.",
        "Generally well-prepared and open to student questions.",
        "Teaching is solid and the main concepts came across well.",
        "Approachable and fair, with mostly clear explanations.",
        "Covers the syllabus properly and gives useful examples.",
        "Reliable and organised, with clear explanations most of the time.",
        "Knows the subject well and keeps the class on track.",
        "Helpful feedback and a steady, clear teaching style.",
      ],
      C: [
        "Covers the content, though explanations could be clearer at times.",
        "Knows the material but the delivery can be hard to follow.",
        "Some topics were explained well, others felt rushed.",
        "Adequate teaching, with limited interaction in class.",
        "Gets through the syllabus but examples were often limited.",
        "Reasonable effort, though pacing made some lectures hard to follow.",
      ],
      D: [
        "Basic coverage of the topics, but clarity was a real issue.",
        "Struggled to explain concepts in a way that was easy to follow.",
        "Limited engagement and explanations were often unclear.",
        "The material was covered but not communicated effectively.",
        "Hard to follow lectures with little room for questions.",
      ],
    },
    improvement: {
      A: [
        "Nothing major, the current approach works really well.",
        "Maybe a few more practice problems, but overall excellent.",
        "Keep it up; perhaps add some optional extra readings.",
        "Very little to change; more real-world case studies would be a bonus.",
        "Honestly hard to fault; slightly more time for Q&A could help.",
      ],
      B: [
        "A few more worked examples would strengthen the lectures.",
        "More interactive activities could lift engagement further.",
        "Slightly slower pacing on the harder topics would help.",
        "More timely feedback on assignments would be useful.",
        "Short recaps at the start of class would help retention.",
      ],
      C: [
        "Clearer explanations and a steadier pace would improve the course.",
        "More examples and in-class interaction are needed.",
        "Breaking down difficult topics step by step would help a lot.",
        "More structured notes and timely feedback would make a difference.",
      ],
      D: [
        "Lectures need clearer structure and much simpler explanations.",
        "More preparation and student interaction are badly needed.",
        "Pacing and clarity both need significant improvement.",
        "Clearer communication and better-organised material would help greatly.",
      ],
    },
    yesno: {
      A: [
        "Yes, absolutely, I'd gladly take another course with this instructor.",
        "Definitely yes, one of the best teachers I've had.",
        "Yes, without hesitation.",
      ],
      B: ["Yes, I would.", "Yes, it was a good experience overall.", "Yes, I'd be happy to."],
      C: ["Maybe, depending on the course.", "Possibly, though I'm not certain.", "Undecided, it depends on the subject."],
      D: ["Probably not.", "No, I'd prefer a different instructor.", "Likely not."],
    },
    overall: {
      A: [
        "The online learning experience was smooth, well-organised, and effective.",
        "Great online delivery, clear content and easy to stay engaged.",
        "Very effective online setup; materials and sessions were well-managed.",
        "Online classes were well-structured and genuinely helpful.",
      ],
      B: [
        "The online learning worked well overall with only minor issues.",
        "A good online experience; a few tweaks would make it even better.",
        "Generally smooth online delivery and accessible materials.",
        "Solid online setup, with room for slightly better interaction.",
      ],
      C: [
        "The online experience was okay but had some technical and pacing issues.",
        "Workable online, though engagement and clarity could improve.",
        "Average online delivery; materials were sometimes hard to access.",
      ],
      D: [
        "The online learning was difficult to follow and poorly organised.",
        "Frequent issues made the online experience frustrating.",
        "Online delivery needs significant improvement in clarity and support.",
      ],
    },
  };

  // Pick a comment of the given type+tier that hasn't been used yet this run.
  // `used` is { type: [strings] } and is mutated. Resets a type's pool once drained.
  QEC.pickComment = function (type, tier, used) {
    const pool = (QEC.COMMENTS[type] && QEC.COMMENTS[type][tier]) || [];
    if (!pool.length) return "";
    used[type] = used[type] || [];
    let available = pool.filter(function (c) {
      return used[type].indexOf(c) === -1;
    });
    if (!available.length) {
      used[type] = [];
      available = pool.slice();
    }
    const choice = available[Math.floor(Math.random() * available.length)];
    used[type].push(choice);
    return choice;
  };
})(typeof window !== "undefined" ? window : globalThis);

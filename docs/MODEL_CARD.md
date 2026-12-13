# Model card

**What it is:** TF-IDF character n-grams (2 to 5) with multinomial logistic regression, in scikit-learn. Stored as JSON, never as pickle.

**What it may do:** raise an AMBER call to RED for human review, when P(RED) is 0.80 or more and a listed high-risk context was heard (rule ML-ESC-01).

**What it may not do:** touch a GREEN call, act before a rule has matched, lower a level, diagnose, or send anyone. Written rules decide everything else.

## Data

All data is synthetic, generated from templates with seed 20260112. There are no real calls.

| Split | Rows | RED | AMBER | GREEN | Withheld phrases |
|---|---|---|---|---|---|
| Train | 600 | 210 | 210 | 180 | 0 |
| Test | 200 | 84 | 66 | 50 | 15 |
| Feedback seed | 40 | 28 | 12 | 0 | 28 |

Phrases about vision going dark in pregnancy ("aankh ke aage andhera") are kept out of v1's training data on purpose. v1 misses them, a dispatcher corrects one, and v2 learns. The feedback seed holds more corrections of the same kind, also synthetic.

## Results

"System" is the rules plus the model, fed one clause at a time with no lowering, as on a real call. It is the number that matters.

| Measure, 200 synthetic test calls | v1 system | v2 system | v1 model only | v2 model only |
|---|---|---|---|---|
| RED recall | 71.4% | 83.3% | 83.3% | 98.8% |
| RED precision | 95.2% | 95.9% | 98.6% | 97.7% |
| Accuracy | 86.5% | 91.5% | 92.5% | 98.5% |
| Recall on withheld phrases | 0.0% | 66.7% | 20.0% | 100.0% |
| GREEN calls raised | 0 of 50 | 0 of 50 | 0 of 50 | 0 of 50 |
| Median speech before RED | 4.0 s | 4.4 s | | |

System, true level against answer:

| | v1 RED | v1 AMBER | v1 GREEN | v2 RED | v2 AMBER | v2 GREEN |
|---|---|---|---|---|---|---|
| RED | 60 | 24 | 0 | 70 | 14 | 0 |
| AMBER | 3 | 63 | 0 | 3 | 63 | 0 |
| GREEN | 0 | 0 | 50 | 0 | 0 | 50 |

v2 here was trained on 600 base rows, the 40 seed rows and one live correction. The build brief guessed about 81% recall for v1. The test set also contains paraphrases the rule lexicon does not know, so the measured number is lower. It was not tuned to match.

## Read these numbers with care

- The test set shares templates with the training set. Real calls will score lower.
- The feedback seed and the test set share the withheld phrases. The gain shows that the loop works, not that the model became generally better.
- **v2 still leaves 14 of 84 synthetic RED calls at AMBER.** None went to GREEN, and AMBER still reaches a person.
- Romanised Hindi and Odia dominate. Native script is covered by the rules, not by the model.
- No clinician has reviewed the labels, the rules or the 0.80 threshold.

## Known rule gaps

These come from the rule list in the brief and need a clinician's decision:

- Bleeding during pregnancy, before delivery, matches no RED rule.
- Heavy bleeding from an injury, with no other danger sign, matches no RED rule.

Both fall back to AMBER for a person to judge.

## Experiment: more data from Adaption (2026-12-13)

`backend/adaption_expand.py` sent our 600 made-up training sentences to Adaption. It wrote 600 new ones and translated a quarter of them all into Hindi and Odia: 1,426 new rows. 1,132 were used for training.

- **Its levels could not be trusted.** Of 65 new sentences it marked GREEN, nearly all were emergencies, such as a child choking. Invented sentences were used only when marked RED. Translations of our own sentences kept our level.
- A quarter of the translations of our sentences (96) never reached training. They are the Hindi and Odia script test below. They share templates with the training data, and some translations are wrong.

| System, rules plus model | v1 | With Adaption data |
|---|---|---|
| 200 test calls: RED recall | 71.4% (60 of 84) | 73.8% (62 of 84) |
| 200 test calls: RED precision | 95.2% | 96.9% |
| 200 test calls: accuracy | 86.5% | 88.0% |
| 96 in native script: RED recall | 28.6% (12 of 42) | 28.6% (12 of 42) |
| 96 in native script: AMBER wrongly raised to RED | 0 of 26 | 2 of 26 |

The gain is two calls, too few to call an improvement, so v1 stays in the app. The useful result is the last test: **most RED calls in Hindi or Odia script stay at AMBER**, because the rules know few words in those scripts. None went to GREEN. The model cannot fix this alone, since it may only act after a rule has matched.

### What we changed because of it: rules 1.0.1, word list 1.1.0

We added about 430 Hindi and Odia phrases, chosen from the training translations only, then ran the 96 kept-back sentences once. The model is still v1.

| 96 in native script, rules plus v1 | Before | After |
|---|---|---|
| RED recall | 28.6% (12 of 42) | 52.4% (22 of 42) |
| AMBER wrongly raised to RED | 0 of 26 | 0 of 26 |
| GREEN kept at AMBER | 19 of 28 | 6 of 28 |
| Accuracy | 49.0% | 72.9% |

The 200 romanised test calls did not change. In most of the 20 RED sentences still missed, the translation had lost the emergency (for example "my son is ill"). After reading them we added 11 more phrases. They are not in the numbers above, and this test can no longer be called unseen.

It also showed that "kya karna chahiye" (what should I do?) could make a nosebleed that will not stop GREEN. That phrase no longer counts as an information question, and bleeding, chest pain or fainting now blocks that rule.

No Hindi speaker, Odia speaker or clinician has reviewed the new phrases.

### Rules 1.1.0, word list 1.2.0 (2026-12-13)

We added rules, words and first-aid texts for loose motions, bleeding, burns, poisoning, choking, drowning, electric shock, stroke, heat stroke, animal bites, one-day fever and bleeding in pregnancy. The caller now sees first-aid text after the first message, even when no rule matches.

The 200 test calls did not change. On the 96 native-script sentences, RED recall is now 61.9% (26 of 42), but we had already read those sentences, so it is not a fair test. Neither set was made to test the new emergencies. Their texts follow common first-aid advice and, like all the others, are waiting for a clinician and a language expert.

### Rules 1.2.0, word list 1.3.0, questions 1.0.0 (2026-12-13)

After the first message the caller is asked up to four danger questions, one at a time. Each answer becomes fixed words that go through the same rules. Automatic tests confirm that a dangerous answer always gives RED, that other answers never change the level, and that the app and the reference give the same result on 336 answer paths. The model never reads the answers, and they are not used for training.

The test calls have no answers in them, so **the numbers above do not show any gain from the questions**. They depend on the caller answering correctly. The questions are waiting for a clinician and a language expert.

Chest pain alone now gives AMBER with its own advice. The 200 test calls did not change.

To reproduce: open Admin and press the button on the Learning page.

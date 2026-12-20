# Версия 3.0

- Валет внутри цепочки проведения через девятку считается обычной проведённой картой.
- Заказ масти от завершающего вальта применяется только если валет стоит последним в последовательности.
- Щиты получили более заметный индикатор здоровья на игровых местах.
- Обновлена визуальная тема: премиальный фэнтези-стол, мягкие аметистовые, сапфировые и золотые акценты.
- Усилено раскрытие карт в конце раунда, добавлены последовательные задержки раскрытия и эффекты попадания/разрушения щита.
- Сохранены существующие расчёты урона, очков, восстановления щита и перехода остаточного урона.


## Update 3.1 — ready-up and responsiveness
- Removed automatic round restart: every non-eliminated human player must press **ГОТОВО** before the next deal begins.
- Ready state and live ready counter are synchronized for everyone in the room; bots and eliminated players do not block the next round.
- Highlighted playable cards continue to use server-validated `playable` state.
- Reduced unnecessary hand/log DOM rebuilds and coalesced persistence writes to reduce main-thread and disk work.
- Prefer WebSocket transport with polling fallback for lower-latency updates.

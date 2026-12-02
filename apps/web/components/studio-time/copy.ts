/**
 * Copyright (c) Studio fork contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { useTranslation } from "@plane/i18n";

const en = {
  title: "Time tracking", estimate: "Estimate (hours)", logged: "Logged", start: "Start timer", stop: "Stop",
  add: "Log time", entries: "Time entries", history: "Change history", save: "Save", cancel: "Cancel",
  edit: "Edit", remove: "Delete", duration: "Duration (h:mm or decimal hours)", date: "Work date", note: "Note",
  prev: "Previous", next: "Next", none: "No entries yet", noHistory: "No changes yet", waiting: "Loading…",
  invalid: "Check the duration and date.", invalidHours: "Enter hours with up to two decimal places.",
  failed: "Unable to save. Check the connection and retry.", conflict: "This changed in another session. Review the latest values.",
  unavailable: "Time tracking is unavailable.", retry: "Retry", deleteConfirm: "Delete this entry? Its history will be kept.",
  switchTimer: (a: string, b: string) => `Stop ${a} and start ${b}?`,
  actions: { start: "Started", stop: "Stopped", switch: "Switched tasks", manual: "Logged manually", edit: "Edited", delete: "Deleted", access_ended: "Closed after access changed" },
  system: "System", timer: "Timer", manual: "Manual", before: "Before", after: "After", deleted: "Deleted", active: "Running",
};
const ru: typeof en = {
  title: "Учёт времени", estimate: "Оценка, ч", logged: "Списано", start: "Запустить таймер", stop: "Стоп",
  add: "Добавить время", entries: "Записи времени", history: "История изменений", save: "Сохранить", cancel: "Отмена",
  edit: "Изменить", remove: "Удалить", duration: "Длительность (ч:мм или в часах)", date: "Дата работы", note: "Комментарий",
  prev: "Назад", next: "Дальше", none: "Записей пока нет", noHistory: "Изменений пока нет", waiting: "Загрузка…",
  invalid: "Проверьте длительность и дату.", invalidHours: "Введите часы с точностью до сотых.",
  failed: "Не удалось сохранить. Проверьте соединение и повторите.", conflict: "Данные изменились. Проверьте новые значения.",
  unavailable: "Учёт времени недоступен.", retry: "Повторить", deleteConfirm: "Удалить запись? Она останется в истории.",
  switchTimer: (a, b) => `Остановить ${a} и начать ${b}?`,
  actions: { start: "Таймер запущен", stop: "Таймер остановлен", switch: "Смена задачи", manual: "Внесено вручную", edit: "Исправлено", delete: "Удалено", access_ended: "Закрыто после изменения доступа" },
  system: "Система", timer: "Таймер", manual: "Вручную", before: "До", after: "После", deleted: "Удалено", active: "Идёт отсчёт",
};
export function useTimeCopy() {
  const { currentLocale } = useTranslation();
  return currentLocale?.startsWith("ru") ? ru : en;
}

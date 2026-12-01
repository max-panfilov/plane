# Plane для студии Панфилова

Мы ведём проекты и задачи студии в собственной версии Plane Community. В этом репозитории храним доработки команды и объединяем их со стабильными выпусками Plane.

[Открыть рабочее пространство](https://plane.ratio.bz/panfilov/) · [Руководство по работе с форком](studio/README.md) · [Релизы студии](https://github.com/max-panfilov/plane/releases)

## Что мы изменили

В первом релизе студии мы убрали кнопку «Star us on GitHub» из шапки рабочего пространства. В меню **Help → Source code** можно открыть исходный код именно той версии, которая сейчас работает у команды. [Релиз v1.5.1-studio.1](https://github.com/max-panfilov/plane/releases/tag/v1.5.1-studio.1)

## Как внести доработку

Создайте ветку от `origin/studio` и откройте pull request в `max-panfilov/plane:studio`. После ревью запустите `studio/check-revision.sh HEAD` для проверенного коммита. Когда проверка `studio/web` пройдёт, PR можно объединить. Команды для обновления из upstream, сборки, выпуска и отката собраны в [руководстве по работе с форком](studio/README.md).

## Исходный проект и лицензия

Plane Community разрабатывают Plane Software, Inc. и участники проекта. Код форка распространяется по лицензии GNU AGPL v3. [Исходный репозиторий Plane](https://github.com/makeplane/plane) · [Лицензия](LICENSE.txt) · [Авторские права](COPYRIGHT.txt)

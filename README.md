# Hangman Vocabulary Generator

Proyecto listo para publicar en GitHub Pages.

## Estructura

```text
index.html
admin.html
assets/css/styles.css
assets/js/app.js
assets/js/word-bank.js
```

## Cómo agregar palabras fácilmente

1. Abre `admin.html`.
2. Selecciona el nivel: Inglés I, II, III o IV.
3. Escribe una categoría.
4. Agrega una palabra por línea.

Puedes escribir solo la palabra:

```text
cat
dog
lion
```

O con traducción:

```text
cat = gato
dog = perro
lion = león
```

5. Presiona **Agregar al banco**.
6. Presiona **Descargar word-bank.js**.
7. En GitHub reemplaza este archivo:

```text
assets/js/word-bank.js
```

8. Haz commit y GitHub Pages actualizará el juego.

## Publicar en GitHub Pages

1. Sube todos los archivos del proyecto al repositorio.
2. En GitHub, entra a **Settings > Pages**.
3. En **Build and deployment**, selecciona la rama principal y la carpeta raíz.
4. Guarda los cambios.

## Archivo que se edita

Para cambiar palabras manualmente, edita solo:

```text
assets/js/word-bank.js
```

No necesitas tocar `index.html`, `styles.css` ni `app.js`.

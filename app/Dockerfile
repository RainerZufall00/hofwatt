FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY hofwatt ./hofwatt
COPY static ./static
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8080/healthz', timeout=4)"
CMD ["uvicorn", "hofwatt.main:app", "--host", "0.0.0.0", "--port", "8080", "--proxy-headers"]

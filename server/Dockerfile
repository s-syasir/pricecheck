FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY pricecheck ./pricecheck
ENV PRICECHECK_DB=/data/pricecheck.db
VOLUME /data
EXPOSE 8787
CMD ["uvicorn", "pricecheck.main:app", "--host", "0.0.0.0", "--port", "8787"]
